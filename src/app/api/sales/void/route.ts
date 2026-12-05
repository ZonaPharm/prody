import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { reversalSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role, display_name').eq('id', user.id).single()

  const body = await request.json()
  const { sale_id } = body
  if (!sale_id) return NextResponse.json({ error: 'Missing sale_id' }, { status: 400 })

  // Get sale with product and store info
  const { data: sale } = await (supabase.from('sales') as any)
    .select('id, product_id, store_id, sold_by, quantity, sale_price, sale_date, voided, sale_group_id, payment_method')
    .eq('id', sale_id)
    .single()

  if (!sale) return NextResponse.json({ error: 'Продажбата не е намерена' }, { status: 404 })
  if (sale.voided) return NextResponse.json({ error: 'Продажбата вече е сторнирана' }, { status: 400 })

  // Seller can only void their own sales
  if (profile?.role !== 'admin' && sale.sold_by !== user.id) {
    return NextResponse.json({ error: 'Можете да сторнирате само ваши продажби' }, { status: 403 })
  }

  const admin = createAdminClient()
  const now = new Date().toISOString()

  // A sale with a касов бон is voided only with a сторно printed on the device
  // (GET /api/fiscal/reversal, then printed in the store's browser). The сторно is
  // written down first; sent again, it is written once.
  let reversalNote = ''
  if (sale.sale_group_id) {
    const { data: original } = await (admin.from('fiscal_receipts') as any)
      .select('id, device_id, unp, amount')
      .eq('sale_group_id', sale.sale_group_id)
      .eq('kind', 'sale')
      .maybeSingle()
    if (original) {
      if (!body.fiscal) {
        return NextResponse.json({ error: 'Тази продажба има касов бон: сторното се прави от касата в магазина', needs_reversal: true }, { status: 409 })
      }
      const parsed = reversalSchema.safeParse(body)
      if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
      const r = parsed.data
      const { error: revError } = await (admin as any).rpc('fiscal_record_receipt', {
        p_id: r.fiscal.receipt_id,
        p_device: original.device_id,
        p_user: user.id,
        p_kind: 'reversal',
        p_sale_group: sale.sale_group_id,
        p_unp: r.fiscal.unp,
        p_payment: sale.payment_method === 'card' ? 'card' : 'cash',
        p_amount: Number(sale.sale_price) * sale.quantity,
        p_request: r.fiscal.request,
        p_receipt_number: r.fiscal.receipt_number,
        p_receipt_datetime: r.fiscal.receipt_datetime,
        p_fiscal_memory_serial: r.fiscal.fiscal_memory_serial,
        p_confirmed_by_hand: r.fiscal.confirmed_by_hand,
        p_printed_at: r.fiscal.printed_at,
        p_original: original.id,
        p_sale: sale.id,
        p_reason: r.reason,
      })
      if (revError) {
        console.error('reversal record failed:', JSON.stringify(revError))
        return NextResponse.json({ error: `Сторното не можа да се запише: ${revError.message}` }, { status: revError.code === '22023' ? 400 : 500 })
      }
      reversalNote = `, сторно бон ${r.fiscal.receipt_number ?? '(потвърден на ръка)'} по УНП ${r.fiscal.unp}`
    }
  }

  // Mark sale as voided
  await (admin.from('sales') as any)
    .update({ voided: true, voided_at: now, voided_by: user.id })
    .eq('id', sale_id)

  // Return stock: create a new batch with the sold quantity at 0 cost
  const { data: batch } = await (admin.from('stock_batches') as any)
    .insert({
      product_id: sale.product_id,
      store_id: sale.store_id,
      quantity_remaining: sale.quantity,
      unit_cost: 0,
    })
    .select('id')
    .single()

  if (batch) {
    // Record void movement
    await (admin.from('stock_movements') as any).insert({
      product_id: sale.product_id,
      store_id: sale.store_id,
      batch_id: batch.id,
      type: 'void',
      quantity: sale.quantity,
      unit_cost: 0,
      unit_price: sale.sale_price,
      sale_id: sale.id,
      notes: 'Сторнирана продажба — връщане на склад',
      created_by: user.id,
    })
  }

  // Update product quantity_on_hand
  const { data: prod } = await (admin.from('products') as any)
    .select('quantity_on_hand').eq('id', sale.product_id).single()
  if (prod) {
    await (admin.from('products') as any)
      .update({ quantity_on_hand: prod.quantity_on_hand + sale.quantity })
      .eq('id', sale.product_id)
  }

  await logAction({
    action: 'sale_void',
    userId: user.id,
    userName: profile?.display_name || user.email,
    entityType: 'sale',
    entityId: sale_id,
    details: `Сторнирана продажба: ${sale.quantity} бр. от ${sale.product_id}${reversalNote}`,
  }, admin)

  return NextResponse.json({ success: true, voided: true })
}
