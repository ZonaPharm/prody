import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { reversalSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'
import { isUuid } from '@/lib/deliveries/api'
import { voidQuantity } from '@/lib/sales/void-quantity'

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

  // The whole row, or only some of its units (partial сторно: quantity + part_id,
  // the id of the row the returned units get, made once by the page).
  const plan = voidQuantity(sale.quantity, body.quantity)
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 })
  if (plan.part && !isUuid(body.part_id)) return NextResponse.json({ error: 'Липсва номер на сторното' }, { status: 400 })

  const admin = createAdminClient()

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
      if (plan.part) {
        // Partial: the сторно receipt is recorded with the split, in one transaction.
        return partialVoid({
          admin, saleId: sale_id, partId: body.part_id, quantity: plan.quantity, userId: user.id,
          fiscal: {
            id: r.fiscal.receipt_id, device_id: original.device_id, unp: r.fiscal.unp,
            payment: sale.payment_method === 'card' ? 'card' : 'cash',
            request: r.fiscal.request, receipt_number: r.fiscal.receipt_number,
            receipt_datetime: r.fiscal.receipt_datetime, fiscal_memory_serial: r.fiscal.fiscal_memory_serial,
            confirmed_by_hand: r.fiscal.confirmed_by_hand, printed_at: r.fiscal.printed_at,
            original_id: original.id, reason: r.reason,
          },
          log: { userName: profile?.display_name || user.email, rowQuantity: sale.quantity, productId: sale.product_id,
                 note: `, сторно бон ${r.fiscal.receipt_number ?? '(потвърден на ръка)'} по УНП ${r.fiscal.unp}` },
        })
      }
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

  if (plan.part) {
    return partialVoid({
      admin, saleId: sale_id, partId: body.part_id, quantity: plan.quantity, userId: user.id, fiscal: null,
      log: { userName: profile?.display_name || user.email, rowQuantity: sale.quantity, productId: sale.product_id, note: '' },
    })
  }

  // Voided and the units returned in one transaction (void_sale, migration
  // 20261217_stock_revision). It used to be three separate writes from here,
  // unchecked: a double click returned the units twice, and a failed write
  // left a voided sale whose stock never came back.
  const { error: voidError } = await (admin as any).rpc('void_sale', { p_sale: sale_id, p_user: user.id })
  if (voidError) {
    if (voidError.code === '55000') {
      return NextResponse.json({ error: 'Продажбата вече е сторнирана' }, { status: 400 })
    }
    console.error('void_sale failed:', JSON.stringify(voidError))
    return NextResponse.json({ error: 'Сторното не можа да се запише' }, { status: 500 })
  }

  await logAction({
    action: 'sale_void',
    userId: user.id,
    userName: profile?.display_name || user.email,
    entityType: 'sale',
    entityId: sale_id,
    details: `Сторнирана продажба: ${sale.quantity} бр. от ${sale.product_id}${reversalNote}`,
  })

  return NextResponse.json({ success: true, voided: true })
}

/**
 * Partial сторно: void_sale_units (migration 20261221) lowers the row by the
 * units returned and writes them as a voided row of their own, returns them to
 * the store and, with a касов бон, records the сторно receipt — all or nothing.
 */
async function partialVoid({ admin, saleId, partId, quantity, userId, fiscal, log }: {
  admin: ReturnType<typeof createAdminClient>
  saleId: string
  partId: string
  quantity: number
  userId: string
  fiscal: Record<string, unknown> | null
  log: { userName: string | null | undefined; rowQuantity: number; productId: string; note: string }
}) {
  const { data, error } = await (admin as any).rpc('void_sale_units', {
    p_sale: saleId, p_quantity: quantity, p_user: userId, p_part: partId, p_fiscal: fiscal,
  })
  if (error) {
    if (error.code === '55000') return NextResponse.json({ error: 'Продажбата вече е сторнирана' }, { status: 400 })
    if (error.code === 'P0002') return NextResponse.json({ error: 'Продажбата не е намерена' }, { status: 404 })
    if (error.code === '22023') return NextResponse.json({ error: error.message }, { status: 400 })
    if (error.code === '23505') return NextResponse.json({ error: 'Това сторно вече е записано с други данни' }, { status: 409 })
    // Before the migration the function is not there.
    if (error.code === 'PGRST202' || error.code === '42883') {
      return NextResponse.json({ error: 'Сторно на част от бройките още не е включено. Сторнирайте целия ред.' }, { status: 501 })
    }
    console.error('void_sale_units failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Сторното не можа да се запише' }, { status: 500 })
  }

  if (!data?.duplicate) {
    await logAction({
      action: 'sale_void',
      userId,
      userName: log.userName ?? undefined,
      entityType: 'sale',
      entityId: saleId,
      details: `Частично сторно: ${quantity} от ${log.rowQuantity} бр. от ${log.productId}${log.note}`,
    })
  }

  return NextResponse.json({ success: true, voided: true, part_id: partId, quantity, left: data?.left ?? null })
}
