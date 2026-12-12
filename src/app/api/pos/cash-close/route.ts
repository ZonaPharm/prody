import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canSell } from '@/lib/roles'
import { sofiaToday } from '@/lib/date-utils'
import { logAction } from '@/lib/audit'
import { countIsCurrent, difference, differenceText, handedOver } from '@/lib/pos/cash-close'
import { closesOfDay, computeClose, deviceMoney, lastDrawerMove, previousClose, zReportOfDay, storeHasDevice, toCloseRow, CLOSE_COLUMNS } from '@/lib/pos/cash-close-data'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i

async function seller() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: profile } = await (supabase.from('users') as any)
    .select('is_active, role, roles, display_name').eq('id', user.id).single()
  if (!profile || profile.is_active === false || !canSell(profile)) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { user, profile }
}

/**
 * „Край на деня“ in Каса: what the seller needs to count the drawer, WITHOUT
 * the sum Prody expects (blind count, see cash-close.ts): whether the store has a
 * касов апарат, this morning's разменни, the money put in / taken out on the device,
 * the result of the last count today, and whether that count is still current
 * (nothing sold or moved after it): the Z report waits for a current count.
 */
export async function GET(request: NextRequest) {
  const who = await seller()
  if (who.error) return who.error
  const storeId = request.nextUrl.searchParams.get('store') || ''
  if (!UUID.test(storeId)) return NextResponse.json({ error: 'Изберете обект' }, { status: 400 })

  const day = sofiaToday()
  try {
    const admin = createAdminClient()
    const hasDevice = await storeHasDevice(admin, storeId)
    const [prev, today, money, lastMove, zAt] = await Promise.all([
      previousClose(admin, storeId, day),
      closesOfDay(admin, storeId, day),
      hasDevice ? deviceMoney(admin, storeId, day) : Promise.resolve(null),
      lastDrawerMove(admin, storeId, day),
      hasDevice ? zReportOfDay(admin, storeId, day) : Promise.resolve(null),
    ])
    const last = today[0] ?? null
    return NextResponse.json({
      day,
      store: storeId,
      has_device: hasDevice,
      opening: prev ? prev.left_for_tomorrow : null,
      device_money: money,
      counts_today: today.length,
      last_move_at: lastMove,
      count_current: countIsCurrent(last?.created_at, lastMove),
      // The Z report already ran after the last sale: the day is closed.
      day_closed_at: zAt && countIsCurrent(zAt, lastMove) ? zAt : null,
      last: last && {
        id: last.id,
        counted: last.counted,
        difference: last.difference,
        difference_text: differenceText(last.difference),
        card_difference: last.card_terminal == null ? null : difference(last.card_terminal, last.card_sales),
        left_for_tomorrow: last.left_for_tomorrow,
        note: last.note,
        created_at: last.created_at,
      },
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('pos/cash-close GET', err)
    return NextResponse.json({ error: 'Не можа да се прочете' }, { status: 500 })
  }
}

const money = z.number().finite().min(0).max(9_999_999)

const postSchema = z.object({
  store_id: z.string().regex(UUID),
  counted: money,
  left_for_tomorrow: money,
  /** Only a store without a касов апарат: разменни this morning and money taken out by hand. */
  opening: money.optional(),
  withdrawn: money.optional(),
  card_terminal: money.nullable().optional(),
  note: z.string().max(500).optional(),
})

/** One count of the drawer: Prody works out what should be there, keeps both, answers with the difference. */
export async function POST(request: Request) {
  const who = await seller()
  if (who.error) return who.error
  const parsed = postSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Проверете сумите' }, { status: 400 })
  const b = parsed.data
  if (b.left_for_tomorrow > b.counted) {
    return NextResponse.json({ error: 'Не може да оставите повече, отколкото сте преброили' }, { status: 400 })
  }

  const day = sofiaToday()
  try {
    const admin = createAdminClient()
    const { data: store } = await (admin.from('stores') as any).select('id, name').eq('id', b.store_id).maybeSingle()
    if (!store) return NextResponse.json({ error: 'Няма такъв обект' }, { status: 400 })
    const hasDevice = await storeHasDevice(admin, b.store_id)
    let opening = 0
    if (!hasDevice) {
      opening = b.opening ?? (await previousClose(admin, b.store_id, day))?.left_for_tomorrow ?? 0
    }
    const f = await computeClose(admin, b.store_id, day, { hasDevice, opening, manualOut: hasDevice ? 0 : (b.withdrawn ?? 0) })
    const note = b.note?.trim() || null

    const { data: saved, error } = await (admin.from('cash_closes') as any).insert({
      store_id: b.store_id,
      day,
      counted: b.counted,
      expected: f.expected,
      opening: f.opening,
      deposits: f.deposits,
      withdrawals: f.withdrawals,
      cash_sales: f.cashSales,
      refunds: f.refunds,
      has_device: hasDevice,
      card_sales: f.card,
      card_terminal: b.card_terminal ?? null,
      left_for_tomorrow: b.left_for_tomorrow,
      note,
      created_by: who.user.id,
    }).select(CLOSE_COLUMNS).single()
    if (error) throw error
    const row = toCloseRow(saved)
    const cardDiff = row.card_terminal == null ? null : difference(row.card_terminal, row.card_sales)

    await logAction({
      action: 'cash_close',
      userId: who.user.id,
      userName: who.profile.display_name,
      entityType: 'store',
      entityId: b.store_id,
      details: `${store.name}: преброени ${row.counted.toFixed(2)} €, ${differenceText(row.difference).toLowerCase()}` +
        (cardDiff == null ? '' : `; карта ${differenceText(cardDiff).toLowerCase()}`),
    })

    return NextResponse.json({
      id: row.id,
      difference: row.difference,
      difference_text: differenceText(row.difference),
      card_difference: cardDiff,
      card_difference_text: cardDiff == null ? null : differenceText(cardDiff),
      handed_over: handedOver(row.counted, row.left_for_tomorrow),
    })
  } catch (err) {
    console.error('pos/cash-close POST', err)
    return NextResponse.json({ error: 'Не можа да се запише. Опитайте пак.' }, { status: 500 })
  }
}

const patchSchema = z.object({ id: z.string().regex(UUID), note: z.string().trim().min(1).max(500) })

/** The seller explains a difference: only the note of their own count of today changes. */
export async function PATCH(request: Request) {
  const who = await seller()
  if (who.error) return who.error
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Напишете бележка' }, { status: 400 })
  try {
    const admin = createAdminClient()
    const { data, error } = await (admin.from('cash_closes') as any)
      .update({ note: parsed.data.note })
      .eq('id', parsed.data.id).eq('created_by', who.user.id).eq('day', sofiaToday())
      .select('id')
    if (error) throw error
    if (!data?.length) return NextResponse.json({ error: 'Броенето не е намерено' }, { status: 404 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('pos/cash-close PATCH', err)
    return NextResponse.json({ error: 'Бележката не можа да се запише' }, { status: 500 })
  }
}
