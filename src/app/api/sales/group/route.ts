import { NextRequest, NextResponse } from 'next/server'
import { canSell } from '@/lib/roles'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { recordFiscalSale } from '@/lib/fiscal/record-sale'

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data: profile } = await (supabase.from('users') as any)
    .select('*')
    .eq('id', user.id)
    .single()

  if (!profile) {
    return NextResponse.json({ error: 'User not found' }, { status: 403 })
  }

  // A deactivated account keeps a valid session until it expires; it must not
  // be able to record sales in the meantime.
  if (profile.is_active === false) {
    return NextResponse.json({ error: 'Акаунтът е деактивиран' }, { status: 403 })
  }
  // Only a Продавач (or an admin) sells; Офис or a driver alone does not.
  if (!canSell(profile)) {
    return NextResponse.json({ error: 'Нямате роля Продавач' }, { status: 403 })
  }

  const body = await request.json()

  // A store with a касов апарат: the till printed the receipt first (it also works
  // without internet) and now sends what was printed. Recorded once, as printed.
  if (body && typeof body === 'object' && body.fiscal) {
    return recordFiscalSale(supabase, profile, body)
  }

  const { store_id, items, payment_method, sale_group_id } = body as {
    store_id: string
    items: { product_id: string; quantity: number; unit_price?: number }[]
    payment_method?: string
    sale_group_id?: string
  }

  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: 'Поне един продукт е задължителен' }, { status: 400 })
  }

  if (!store_id) {
    return NextResponse.json({ error: 'Липсва магазин' }, { status: 400 })
  }

  for (const item of items) {
    if (!isUuid(item?.product_id) || !Number.isInteger(item.quantity) || item.quantity <= 0) {
      return NextResponse.json({ error: 'Невалидно количество' }, { status: 400 })
    }
  }

  // Only the two methods the till offers. Anything else used to be stored as
  // given and then counted as cash by every report.
  const method = payment_method || 'cash'
  if (!['cash', 'card'].includes(method)) {
    return NextResponse.json({ error: 'Невалиден начин на плащане' }, { status: 400 })
  }

  // The till makes the sale id and sends the same one again if the answer is
  // lost, so a second tap cannot record the sale twice. A till page opened
  // before this change sends none: it gets a fresh id, as before.
  if (sale_group_id != null && !isUuid(sale_group_id)) {
    return NextResponse.json({ error: 'Невалиден номер на продажба' }, { status: 400 })
  }
  const saleGroupId = sale_group_id ?? crypto.randomUUID()

  // Verify store exists (RLS will enforce access control)
  const { data: store } = await (supabase.from('stores') as any)
    .select('id')
    .eq('id', store_id)
    .single()

  if (!store) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }

  // One database call writes the whole sale: every sales row, its stock taken
  // from the store's batches (FIFO), the 'sell' movements and the counter. The
  // price comes from the catalogue, not from the browser. If any product is short
  // nothing is written. Sent again with the same id, it writes nothing and says so.
  const admin = createAdminClient()
  const { data: result, error } = await (admin as any).rpc('record_sale', {
    p_group: saleGroupId,
    p_store: store_id,
    p_user: user.id,
    p_payment: method,
    p_items: items.map(i => ({ product_id: i.product_id, quantity: i.quantity })),
  })

  if (error || !result) {
    if (error?.code === '22023') {
      return NextResponse.json({ error: error.message }, { status: 400 })
    }
    if (error?.code === '23505') {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    console.error('record_sale failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Грешка при записване' }, { status: 500 })
  }

  const duplicate = !!result.duplicate
  if (!duplicate) {
    await logAction({
      action: 'sale_group',
      userId: user.id,
      userName: profile?.display_name || user.email,
      entityType: 'sale',
      entityId: saleGroupId,
      details: `Продажба: ${items.length} артикула, плащане ${method}`,
    })
  }

  return NextResponse.json({
    success: true,
    sale_group_id: saleGroupId,
    duplicate,
    payment_method: result.payment_method ?? method,
    count: items.length,
  })
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v)
}
