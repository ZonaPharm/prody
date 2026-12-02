import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { PRODUCT_INFO_COLUMNS, PRODUCT_INFO_COLUMNS_BASIC, productInfoSections } from '@/lib/products/info'

/**
 * The „i“ on a product picture (till, Заявки): its description and the shop
 * texts, for anyone signed in with an active account. Read when the seller
 * opens it, so the till does not carry every description on every load.
 * Only the reading texts and the name go out: no purchase price, no stock.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('is_active').eq('id', user.id).single()
  if (!profile || profile.is_active === false) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const admin = createAdminClient()
  const read = (cols: string) => (admin.from('products') as any).select(cols).eq('id', id).maybeSingle()
  let { data, error } = await read(PRODUCT_INFO_COLUMNS)
  if (error) {
    // A database without the shop columns still shows the description.
    console.error('products/info: shop texts', error)
    ;({ data, error } = await read(PRODUCT_INFO_COLUMNS_BASIC))
  }
  if (error) return NextResponse.json({ error: 'Не можа да се прочете' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  return NextResponse.json({ id: data.id, name: data.name, sections: productInfoSections(data) })
}
