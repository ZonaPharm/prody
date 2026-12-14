import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { revisionGate } from '@/lib/revision/server'
import { fetchAll } from '@/lib/fetch-all'
import { isConflict } from '@/lib/revision/live'

const from = (admin: ReturnType<typeof createAdminClient>, table: string) => (admin.from as (t: string) => any)(table)

/**
 * GET: the revision's state and every counted line, for screens that are open
 * at the same time (polled every few seconds). Light: no products, no stock.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })

  const admin = createAdminClient()
  try {
    const [count, lines, users] = await Promise.all([
      from(admin, 'stock_counts').select('id, status, closed_by').eq('id', id).maybeSingle(),
      fetchAll<any>(() => from(admin, 'stock_count_lines')
        .select('product_id, counted_qty, system_qty, counted_at, counted_by').eq('count_id', id).order('id')),
      from(admin, 'users').select('id, display_name, email'),
    ])
    if (count.error) throw count.error
    if (!count.data) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })
    const names = new Map<string, string>()
    for (const u of users.data || []) names.set(u.id, u.display_name || u.email)
    return NextResponse.json({
      status: count.data.status,
      closedBy: count.data.closed_by ? names.get(count.data.closed_by) ?? null : null,
      lines: lines.map(l => ({
        productId: l.product_id,
        counted: l.counted_qty,
        expectedAtCount: l.system_qty,
        countedAt: l.counted_at,
        countedBy: names.get(l.counted_by) ?? null,
      })),
    })
  } catch (err: any) {
    console.error('revision lines load failed:', err?.message || err)
    return NextResponse.json({ error: 'Бройките не можаха да се заредят' }, { status: 500 })
  }
}

/**
 * POST {product_id, qty, prev_counted_at?}: what was counted for one product
 * (qty null clears it). Answers with the line as stored: the database keeps
 * next to it what should have been on the shelf at this moment.
 *
 * prev_counted_at is when the line the screen shows was counted (null: none).
 * If someone else has counted the product since, nothing is saved and the
 * answer (409, conflict) carries their line; entering the number again saves
 * it. Screens opened before this check send no prev_counted_at and save as before.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await revisionGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  const body = await request.json().catch(() => null)
  const productId = body?.product_id
  const qty = body?.qty
  if (!isUuid(id) || !isUuid(productId)) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })
  if (qty !== null && !(Number.isInteger(qty) && qty >= 0 && qty <= 100000)) {
    return NextResponse.json({ error: 'Невалидна бройка' }, { status: 400 })
  }

  const admin = createAdminClient()
  if (body && 'prev_counted_at' in body) {
    const prev = typeof body.prev_counted_at === 'string' ? body.prev_counted_at : null
    const { data: cur, error: curErr } = await from(admin, 'stock_count_lines')
      .select('counted_qty, system_qty, counted_at, counted_by')
      .eq('count_id', id).eq('product_id', productId).maybeSingle()
    if (curErr) {
      console.error('revision line check failed:', JSON.stringify(curErr))
      return NextResponse.json({ error: 'Бройката не можа да се запише' }, { status: 500 })
    }
    const stored = cur ? { counted: cur.counted_qty, countedAt: cur.counted_at, countedById: cur.counted_by } : null
    if (isConflict(stored, prev, gate.user.id, qty)) {
      const { data: who } = await from(admin, 'users').select('display_name, email').eq('id', cur.counted_by).maybeSingle()
      const name = who?.display_name || who?.email || 'Друг'
      return NextResponse.json({
        error: `${name} вече преброи ${cur.counted_qty} бр.`,
        conflict: true,
        line: {
          counted: cur.counted_qty,
          expectedAtCount: cur.system_qty,
          countedAt: cur.counted_at,
          countedBy: name,
        },
      }, { status: 409 })
    }
  }
  const { data, error } = await (admin as any).rpc('stock_count_set', {
    p_count: id, p_product: productId, p_qty: qty, p_user: gate.user.id,
  })
  if (error) {
    if (error.code === '55000') return NextResponse.json({ error: error.message, closed: true }, { status: 409 })
    if (error.code === 'P0002' || error.code === '22023') return NextResponse.json({ error: error.message }, { status: 400 })
    console.error('stock_count_set failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Бройката не можа да се запише' }, { status: 500 })
  }
  return NextResponse.json({
    line: data ? {
      counted: data.counted_qty,
      expectedAtCount: data.system_qty,
      countedAt: data.counted_at,
      countedBy: gate.user.name,
    } : null,
  })
}
