import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { exactCodeFilter } from '@/lib/barcodes/lookup'
import { primaryImage } from '@/lib/deliveries/products'

/**
 * Which product has this exact barcode? For the scan screens, to name a product
 * that is not in the list being counted ("Х не е в тази пратка"). Any signed-in
 * person; read with their own session.
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const filter = exactCodeFilter(new URL(request.url).searchParams.get('code'))
  if (!filter) return NextResponse.json({ products: [] })

  const { data, error } = await (supabase.from('products') as any)
    .select('id, name, status, images:product_images(url, is_primary, sort_order)')
    .or(filter)
    .limit(5)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    products: (data ?? []).map((p: any) => ({ id: p.id, name: p.name, status: p.status, image: primaryImage(p.images) })),
  })
}
