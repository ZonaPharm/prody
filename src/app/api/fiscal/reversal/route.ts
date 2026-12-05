import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceById, fiscalGate, storeAllowed } from '@/lib/fiscal/server'
import { isUuid } from '@/lib/deliveries/api'

/**
 * What the till needs to print a сторно for one sale row: the store's device, the
 * original receipt (number, time, fiscal memory, УНП) and the line. The сторно is
 * printed in the browser (the device is in the store) and then sent with
 * POST /api/sales/void; only then is the sale voided.
 */
export async function GET(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response
  const saleId = new URL(request.url).searchParams.get('sale_id')
  if (!isUuid(saleId)) return NextResponse.json({ error: 'Невалидна продажба' }, { status: 400 })

  const admin = createAdminClient()
  const { data: sale } = await (admin.from('sales') as any)
    .select('id, product_id, store_id, sold_by, quantity, sale_price, sale_group_id, payment_method, voided, products(name, vat_group)')
    .eq('id', saleId)
    .maybeSingle()
  if (!sale) return NextResponse.json({ error: 'Продажбата не е намерена' }, { status: 404 })
  if (sale.voided) return NextResponse.json({ error: 'Продажбата вече е сторнирана' }, { status: 400 })
  if (!gate.user.isAdmin && sale.sold_by !== gate.user.id) {
    return NextResponse.json({ error: 'Можете да сторнирате само ваши продажби' }, { status: 403 })
  }
  if (!(await storeAllowed(gate.supabase, sale.store_id))) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }

  const { data: original } = await (admin.from('fiscal_receipts') as any)
    .select('id, device_id, unp, receipt_number, receipt_datetime, fiscal_memory_serial, confirmed_by_hand, payment_method')
    .eq('sale_group_id', sale.sale_group_id)
    .eq('kind', 'sale')
    .maybeSingle()
  if (!original) return NextResponse.json({ fiscal: false })
  if (!original.receipt_number || !original.receipt_datetime || !original.fiscal_memory_serial) {
    return NextResponse.json({
      error: 'За този бон Prody няма номера от касовия апарат (потвърден на ръка). Сторното се прави на самия апарат, после продажбата се сторнира от администратор.',
    }, { status: 409 })
  }
  // Сторно on the device the receipt came from, wherever it is now.
  const device = await deviceById(original.device_id)
  if (!device) return NextResponse.json({ error: 'Касовият апарат не е намерен' }, { status: 404 })

  return NextResponse.json({
    fiscal: true,
    device,
    original: {
      receipt_id: original.id,
      unp: original.unp,
      receiptNumber: original.receipt_number,
      receiptDateTime: original.receipt_datetime,
      fiscalMemorySerial: original.fiscal_memory_serial,
    },
    line: {
      name: sale.products?.name ?? 'Артикул',
      quantity: sale.quantity,
      unitPrice: Number(sale.sale_price),
      vatGroup: sale.products?.vat_group ?? 'Б',
    },
    payment: original.payment_method,
    sale_group_id: sale.sale_group_id,
  })
}
