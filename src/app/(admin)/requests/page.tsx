import { requireAdmin } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getOfficeStock } from '@/lib/requests/office-stock'
import { RequestsClient, type RequestLink } from './requests-client'

export const dynamic = 'force-dynamic'

export default async function RequestsPage() {
  await requireAdmin()
  const supabase = await createServerSupabaseClient()

  const [{ data: reqData }, { data: stores }, { data: products }] = await Promise.all([
    (supabase.from('stock_requests') as any)
      .select('id, product_id, store_id, product:products(name), store:stores(name), requested_qty, status, notes, created_at, accepted_at, in_transit_at, delivered_at')
      .order('created_at', { ascending: false }).limit(100),
    supabase.from('stores').select('id, name, is_warehouse').eq('is_active', true).order('name'),
    supabase.from('products').select('id, name, price, quantity_on_hand').eq('status', 'active').order('name'),
  ])

  const admin = createAdminClient()
  const open = (reqData || []).filter((r: any) => ['pending', 'accepted', 'in_transit'].includes(r.status))
  const openIds: string[] = open.map((r: any) => r.id)
  const productIds: string[] = [...new Set<string>(open.filter((r: any) => r.status !== 'in_transit').map((r: any) => r.product_id as string))]

  // The shipment each open request travels in, and the numbers the admin approved
  // (migration 20261222_request_auto_trip.sql; before it, nothing: the page works
  // as it did). Free Офис stock of the products still waiting, for „Одобри“.
  const [links, office] = await Promise.all([
    openIds.length === 0
      ? Promise.resolve({} as Record<string, RequestLink>)
      : (admin.from('stock_requests') as any)
        .select('id, approved_qty, shipment_id, shipment:shipments(number, status, trip_id, trip:trips(number))')
        .in('id', openIds)
        .then(({ data, error }: { data: any[] | null; error: unknown }) => {
          const out: Record<string, RequestLink> = {}
          if (error) return out
          for (const r of data ?? []) {
            const sh = Array.isArray(r.shipment) ? r.shipment[0] : r.shipment
            const trip = Array.isArray(sh?.trip) ? sh.trip[0] : sh?.trip
            out[r.id] = {
              approved_qty: r.approved_qty ?? null,
              shipment_id: r.shipment_id ?? null,
              shipment_number: sh?.number ?? null,
              shipment_status: sh?.status ?? null,
              trip_id: sh?.trip_id ?? null,
              trip_number: trip?.number ?? null,
            }
          }
          return out
        }),
    getOfficeStock(admin, productIds).catch((e: unknown) => {
      console.error('requests: office stock failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return null
    }),
  ])
  const officeFree: Record<string, number> | null = office
    ? Object.fromEntries(productIds.map(id => [id, office[id]?.free ?? 0]))
    : null

  const requests = (reqData || []).map((r: any) => ({
    id: r.id,
    product_id: r.product_id,
    product_name: Array.isArray(r.product) ? r.product[0]?.name : r.product?.name,
    store_id: r.store_id,
    store_name: Array.isArray(r.store) ? r.store[0]?.name : r.store?.name,
    quantity: r.requested_qty,
    status: r.status,
    notes: r.notes,
    created_at: r.created_at,
    accepted_at: r.accepted_at,
    in_transit_at: r.in_transit_at,
    delivered_at: r.delivered_at,
    link: links[r.id] ?? null,
  }))

  return (
    <RequestsClient
      requests={requests}
      stores={(stores || []) as any[]}
      allProducts={(products || []) as any[]}
      officeFree={officeFree}
    />
  )
}
