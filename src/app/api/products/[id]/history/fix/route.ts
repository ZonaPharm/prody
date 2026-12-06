import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { adminApiUser } from '@/lib/admin-api'
import { logAction } from '@/lib/audit'
import { rpcErrorResponse } from '@/lib/rpc-error'
import { createAdminClient } from '@/lib/supabase/admin'

const fixSchema = z.object({
  movement_ids: z.array(z.string().uuid()).min(1).max(200),
  new_qty: z.number().int().min(-100000).max(100000),
  reason: z.string().trim().min(1, 'Напишете причина за поправката').max(500),
  /** What the line was, for the log: „Зареждане 10 бр. в Заимов, 11.09.2026“. */
  label: z.string().max(300).optional(),
})

/**
 * Undo or correct one line of „История“ (a restock, a transfer, a correction)
 * with fix_stock_movements: new 'reversal' movements through the batches, in
 * one transaction; nothing is deleted. CEO and every admin (Владимир, 06.12.2026).
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await adminApiUser()
  if (!gate.ok) return gate.response

  const { id: productId } = await params
  let raw: unknown
  try { raw = await request.json() } catch { raw = null }
  const parsed = fixSchema.safeParse(raw)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Невалидни данни' }, { status: 400 })
  }
  const { movement_ids, new_qty, reason, label } = parsed.data

  const admin = createAdminClient()
  // The line must be this product's: the page asked for it under this product.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated types are out of date (CLAUDE.md)
  const { data: rows, error: readError } = await (admin.from('stock_movements') as any)
    .select('id, product_id')
    .in('id', movement_ids)
  if (readError) return NextResponse.json({ error: 'Движението не се прочете. Опитайте пак.' }, { status: 500 })
  if (!rows?.length || rows.some((r: { product_id: string }) => r.product_id !== productId)) {
    return NextResponse.json({ error: 'Движението не е на този продукт' }, { status: 400 })
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- fix_stock_movements is newer than the generated types
  const { data: fixId, error } = await (admin as any).rpc('fix_stock_movements', {
    p_movement_ids: movement_ids,
    p_new_qty: new_qty,
    p_reason: reason,
    p_user: gate.user.id,
  })
  if (error) {
    const { status, error: message } = rpcErrorResponse(error, 'Поправката не се записа')
    return NextResponse.json({ error: message }, { status })
  }

  await logAction({
    action: 'stock_fix',
    userId: gate.user.id,
    userName: gate.user.display_name || gate.user.email,
    entityType: 'product',
    entityId: productId,
    details: `${label ? `${label}: ` : ''}${new_qty === 0 ? 'отменено' : `поправено на ${new_qty}`}. Причина: ${reason}`,
  })

  return NextResponse.json({ ok: true, fix_id: fixId })
}
