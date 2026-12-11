import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { activeAdminGate } from '@/lib/errors/admin-gate'
import { logAction } from '@/lib/audit'
import { isWooConfigured } from '@/lib/woocommerce'
import { RESERVE_MAX, RESERVE_MIN, clampReserve } from '@/lib/shop-stock/plan'
import { buildShopStockPlan, loadShopStockSettings, runShopStockPush } from '@/lib/shop-stock/sync'

/**
 * Настройки → Онлайн магазин: „Наличности към сайта“.
 *   GET   preview: what the shop says now and what it would become. Writes nothing.
 *         ?reserve=N previews another reserve before it is saved.
 *   POST  { confirm: true } sends the changes now (a fresh plan, not the preview).
 *   PUT   { auto_enabled, reserve } the switch and the reserve.
 * Active admins only.
 */

export const runtime = 'nodejs'
export const maxDuration = 60

function shopError(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  // One line in Грешки is enough: the person sees the message on the screen too.
  console.error('shop stock:', msg)
  return NextResponse.json({ error: `Сайтът не отговори както трябва: ${msg}` }, { status: 502 })
}

export async function GET(request: NextRequest) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  const admin = createAdminClient()
  const settings = await loadShopStockSettings(admin)
  if (!settings) return NextResponse.json({ ready: false, configured: isWooConfigured() })
  if (!isWooConfigured()) return NextResponse.json({ ready: true, configured: false, settings })

  const asked = request.nextUrl.searchParams.get('reserve')
  const reserve = asked == null || asked === '' ? settings.reserve : clampReserve(asked)
  try {
    const plan = await buildShopStockPlan(admin, reserve)
    return NextResponse.json({ ready: true, configured: true, settings, plan })
  } catch (e) {
    return shopError(e)
  }
}

const postSchema = z.object({ confirm: z.literal(true) })

export async function POST(request: NextRequest) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  let raw: unknown
  try { raw = await request.json() } catch { return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 }) }
  if (!postSchema.safeParse(raw).success) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })

  try {
    const out = await runShopStockPush(createAdminClient(), {
      kind: 'manual', userId: gate.profile.id, userName: gate.profile.display_name,
    })
    if (!out.ok) {
      const error = out.reason === 'not_configured' ? 'Сайтът не е свързан на този сървър' : 'Таблицата за настройките още не е създадена'
      return NextResponse.json({ error }, { status: 400 })
    }
    return NextResponse.json({ summary: out.summary, result: out.result, plan: out.plan })
  } catch (e) {
    return shopError(e)
  }
}

const putSchema = z.object({
  auto_enabled: z.boolean(),
  reserve: z.number().int().min(RESERVE_MIN).max(RESERVE_MAX),
})

export async function PUT(request: NextRequest) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  let raw: unknown
  try { raw = await request.json() } catch { return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 }) }
  const parsed = putSchema.safeParse(raw)
  if (!parsed.success) return NextResponse.json({ error: `Резервът трябва да е цяло число от ${RESERVE_MIN} до ${RESERVE_MAX}` }, { status: 400 })
  const b = parsed.data

  const admin = createAdminClient()
  const before = await loadShopStockSettings(admin)
  if (!before) return NextResponse.json({ error: 'Таблицата за настройките още не е създадена' }, { status: 400 })
  // The automatic push starts only after someone has looked at a preview and
  // sent it once by hand: the first write to the live shop is a person's.
  if (b.auto_enabled && !before.auto_enabled && !before.last_run_at) {
    return NextResponse.json({ error: 'Първо изпратете промените веднъж с бутона, после включете „Автоматично“.' }, { status: 400 })
  }

  const { error } = await (admin.from('shop_stock_settings') as any)
    .update({ auto_enabled: b.auto_enabled, reserve: b.reserve, updated_at: new Date().toISOString(), updated_by: gate.profile.id })
    .eq('id', 1)
  if (error) {
    console.error('shop stock settings save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
  }

  await logAction({
    action: 'settings_update',
    userId: gate.profile.id,
    userName: gate.profile.display_name,
    details: `Наличности към сайта: автоматично ${b.auto_enabled ? 'включено' : 'изключено'}, резерв ${b.reserve} бр.`,
  })
  return NextResponse.json({ settings: await loadShopStockSettings(admin) })
}
