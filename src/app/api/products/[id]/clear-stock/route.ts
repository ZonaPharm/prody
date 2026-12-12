import { NextRequest, NextResponse } from 'next/server'
import { adminApiUser } from '@/lib/admin-api'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { rpcErrorResponse } from '@/lib/rpc-error'
import { parseClearStock, reasonLabel } from '@/lib/products/clear-stock'

/**
 * „Първо разчистете наличността“ (src/lib/products/clear-stock.ts): one store's
 * units of a product are written off with a reason and an explanation, or moved
 * to another product in the same store. Each is one database transaction
 * (correct_stock, move_stock_to_product) with its movements, its
 * stock_corrections row(s) and the counters, so „История“ and the ledger check
 * see it. `expected` is the count the screen showed: if a sale changed it since,
 * the database refuses (409) and the screen reloads the numbers.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await adminApiUser()
  if (!gate.ok) return gate.response
  const { id } = await params

  const parsed = parseClearStock(await request.json().catch(() => null), id)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const req = parsed.value

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated types are out of date (CLAUDE.md)
  const admin = createAdminClient() as any
  const [{ data: product }, { data: store }] = await Promise.all([
    admin.from('products').select('id, name').eq('id', id).maybeSingle(),
    admin.from('stores').select('id, name').eq('id', req.store_id).maybeSingle(),
  ])
  if (!product) return NextResponse.json({ error: 'Продуктът не съществува' }, { status: 404 })
  if (!store) return NextResponse.json({ error: 'Обектът не съществува' }, { status: 404 })

  const userName = gate.user.display_name || gate.user.email

  if (req.action === 'write_off') {
    const { data: row, error } = await admin.rpc('correct_stock', {
      p_product: id,
      p_store: req.store_id,
      p_actual: req.expected - req.qty,
      p_reason: req.reason,
      p_notes: req.notes,
      p_user: gate.user.id,
      p_expected: req.expected,
    })
    if (error) return failure(error, 'Бройките не се отписаха')
    await logAction({
      action: 'stock_written_off',
      userId: gate.user.id,
      userName,
      entityType: 'product',
      entityId: id,
      details: `${product.name} @ ${store.name}: −${req.qty} бр. (${req.expected} → ${req.expected - req.qty}) — ${reasonLabel(req.reason)}: ${req.notes}`,
      metadata: { store_id: req.store_id, qty: req.qty, reason: req.reason, correction_id: row?.id ?? null },
    })
    return NextResponse.json({ ok: true, left: req.expected - req.qty })
  }

  const { data: moved, error } = await admin.rpc('move_stock_to_product', {
    p_from: id,
    p_to: req.to_product_id,
    p_store: req.store_id,
    p_qty: req.qty,
    p_notes: req.notes,
    p_user: gate.user.id,
    p_expected: req.expected,
  })
  if (error) return failure(error, 'Бройките не се преместиха')
  await logAction({
    action: 'stock_moved_to_product',
    userId: gate.user.id,
    userName,
    entityType: 'product',
    entityId: id,
    details: `${product.name} → ${moved?.to_name ?? req.to_product_id} @ ${store.name}: ${req.qty} бр. — ${req.notes}`,
    metadata: { store_id: req.store_id, qty: req.qty, to_product_id: req.to_product_id },
  })
  return NextResponse.json({ ok: true, left: moved?.from_left ?? req.expected - req.qty })
}

function failure(error: { code?: string | null; message?: string | null }, fallback: string) {
  if (error.code === '40001') {
    return NextResponse.json({ error: `${error.message}. Числата са обновени, проверете и опитайте пак.`, changed: true }, { status: 409 })
  }
  const { status, error: message } = rpcErrorResponse(error, fallback)
  if (status === 500) console.error('clear-stock failed:', JSON.stringify(error))
  return NextResponse.json({ error: message }, { status })
}
