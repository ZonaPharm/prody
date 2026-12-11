import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { firstIssue } from '@/lib/deliveries/schemas'
import { deviceById, storeAllowed } from './server'
import { fiscalSaleSchema, itemsTotal, soldAtProblem } from './schemas'
import { toCents } from './erpnet'

type Supabase = Parameters<typeof storeAllowed>[0]

/**
 * A till sale whose fiscal receipt is already printed (POST /api/sales/group with
 * `fiscal`). Unlike a sale without a device, it is not refused for stock or price:
 * the customer has paid and holds the receipt, so Prody records what was printed.
 * Anything odd (a price that differs from the catalogue, stock that was not there)
 * is written to the log instead.
 *
 * Sent again (lost answer, the offline queue), it is recorded once: both database
 * functions return what is already there.
 */
export async function recordFiscalSale(
  supabase: Supabase,
  user: { id: string; display_name?: string | null; email?: string | null },
  raw: unknown,
): Promise<NextResponse> {
  const parsed = fiscalSaleSchema.safeParse(raw)
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const sale = parsed.data
  const f = sale.fiscal

  const timeProblem = soldAtProblem(sale.sold_at)
  if (timeProblem) return NextResponse.json({ error: timeProblem }, { status: 400 })

  if (!(await storeAllowed(supabase, sale.store_id))) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }
  const device = await deviceById(f.device_id)
  if (!device || device.store_id !== sale.store_id) {
    return NextResponse.json({ error: 'Касовият апарат не е на този магазин' }, { status: 400 })
  }

  const amount = itemsTotal(sale.items)
  const payments = Array.isArray((f.request as any).payments) ? (f.request as any).payments : []
  const paid = payments.reduce((s: number, p: any) => s + toCents(Number(p?.amount) || 0), 0)
  if (amount <= 0 || paid !== toCents(amount)) {
    return NextResponse.json({ error: 'Сумата на бона не съвпада с продуктите' }, { status: 400 })
  }

  const admin = createAdminClient()
  const ids = [...new Set(sale.items.map(i => i.product_id))]
  const { data: products } = await (admin.from('products') as any).select('id, name, price').in('id', ids)
  const byId = new Map<string, { name: string; price: number | null }>((products ?? []).map((p: any) => [p.id, p]))
  const missing = ids.filter(id => !byId.has(id))
  if (missing.length) return NextResponse.json({ error: 'Продуктът не съществува' }, { status: 400 })
  // „До изчерпване“ (migration 20270107): the old price is the right one while the store
  // has old units; the check below compares with it. Without the function: the catalogue.
  const { data: storePrices } = await (admin as any).rpc('store_prices', { p_store: sale.store_id })
  for (const sp of (storePrices ?? []) as { product_id: string; price: number | string }[]) {
    const p = byId.get(sp.product_id)
    if (p) byId.set(sp.product_id, { ...p, price: Number(sp.price) })
  }

  const { error: receiptError } = await (admin as any).rpc('fiscal_record_receipt', {
    p_id: f.receipt_id,
    p_device: device.id,
    p_user: user.id,
    p_kind: 'sale',
    p_sale_group: sale.sale_group_id,
    p_unp: f.unp,
    p_payment: sale.payment_method,
    p_amount: amount,
    p_request: f.request,
    p_receipt_number: f.receipt_number,
    p_receipt_datetime: f.receipt_datetime,
    p_fiscal_memory_serial: f.fiscal_memory_serial,
    p_confirmed_by_hand: f.confirmed_by_hand,
    p_printed_at: f.printed_at,
  })
  if (receiptError) {
    console.error('fiscal_record_receipt failed:', JSON.stringify(receiptError))
    if (receiptError.code === '22023' || receiptError.code === '23505') {
      return NextResponse.json({ error: `Бонът не можа да се запише: ${receiptError.message}` }, { status: 400 })
    }
    return NextResponse.json({ error: 'Грешка при записване на бона' }, { status: 500 })
  }

  const { data: result, error: saleError } = await (admin as any).rpc('record_till_sale', {
    p_group: sale.sale_group_id,
    p_store: sale.store_id,
    p_user: user.id,
    p_payment: sale.payment_method,
    p_sold_at: sale.sold_at,
    p_offline: sale.offline,
    p_items: sale.items,
  })
  if (saleError || !result) {
    console.error('record_till_sale failed:', JSON.stringify(saleError))
    return NextResponse.json({ error: 'Грешка при записване' }, { status: 500 })
  }

  const duplicate = !!result.duplicate
  const short: string[] = result.short ?? []
  if (!duplicate) {
    const who = user.display_name || user.email || undefined
    await logAction({
      action: 'sale_group',
      userId: user.id,
      userName: who,
      entityType: 'sale',
      entityId: sale.sale_group_id,
      details: `Продажба: ${sale.items.length} артикула, плащане ${sale.payment_method}, бон ${f.receipt_number ?? '(потвърден на ръка)'}, УНП ${f.unp}${sale.offline ? ', записана след връщане на интернета' : ''}`,
    })

    const priceDiffs = sale.items
      .filter(i => { const p = byId.get(i.product_id)?.price; return p != null && toCents(Number(p)) !== toCents(i.unit_price) })
      .map(i => `${byId.get(i.product_id)!.name}: бон ${i.unit_price.toFixed(2)} €, каталог ${Number(byId.get(i.product_id)!.price).toFixed(2)} €`)
    if (priceDiffs.length) {
      await logAction({
        action: 'sale_price_differs',
        userId: user.id,
        userName: who,
        entityType: 'sale',
        entityId: sale.sale_group_id,
        details: `Цена на бона различна от каталога (стара цена в касата без интернет?): ${priceDiffs.join('; ')}`,
      })
    }
    if (short.length) {
      await logAction({
        action: 'sale_fifo_failed',
        userId: user.id,
        userName: who,
        entityType: 'sale',
        entityId: sale.sale_group_id,
        details: `Наличността не е намалена (няма достатъчно в обекта) за ${short.length} артикула: ${short.map(id => byId.get(id)?.name ?? id).join(', ')}`,
      })
    }
  }

  return NextResponse.json({ success: true, sale_group_id: sale.sale_group_id, duplicate, short, count: sale.items.length })
}
