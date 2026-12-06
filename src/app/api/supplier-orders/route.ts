import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, parseBody, rpcFailure } from '@/lib/deliveries/api'
import { orderSaveSchema } from '@/lib/supplier-orders/schemas'
import { logAction } from '@/lib/audit'

/**
 * Save a draft order to a supplier (new or existing), the whole draft in one
 * save_supplier_order call, with each line's split per store. Admins only, like
 * entering deliveries.
 */
export async function POST(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true })
  if (!gate.ok) return gate.response

  const body = await parseBody(request, orderSaveSchema)
  if (!body.ok) return body.response
  const { id, expected_updated_at, supplier_id, notes, share_plan, items } = body.data

  const admin = createAdminClient()
  const { data, error } = await (admin as any).rpc('save_supplier_order', {
    p_order_id: id ?? null,
    p_user: gate.user.id,
    p_expected_updated_at: expected_updated_at ?? null,
    p_order: {
      supplier_id,
      notes: notes ?? null,
      share_plan: share_plan ?? false,
      items: items.map(i => ({ product_id: i.product_id, quantity: i.quantity, note: i.note ?? null, plan: i.plan ?? [] })),
    },
  })
  if (error) return rpcFailure('save_supplier_order', error, 'Поръчката не можа да се запази')
  // Only the first save: the editor saves the same order again on every change.
  if (!id && data?.id) {
    await logAction({
      action: 'supplier_order_created', userId: gate.user.id, userName: gate.user.display_name,
      entityType: 'supplier_order', entityId: data.id, details: data.number ? `ПР-${data.number}` : undefined,
    })
  }
  return NextResponse.json(data)
}
