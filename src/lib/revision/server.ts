import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'
import { hasRole } from '@/lib/roles'
import type { RevisionRow } from './rows'

/**
 * Server side of Ревизия. Only an Администратор counts and confirms
 * (Владимир, 2026-12-06: „Админ брои сам“, seeing the system quantity).
 * The revision tables are server-only; everything goes through the
 * stock_count_* functions (migration 20261217_stock_revision).
 */

export type RevisionUser = { id: string; name: string }

export async function revisionGate(): Promise<{ ok: true; user: RevisionUser } | { ok: false; response: NextResponse }> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false || !hasRole(profile, 'admin')) {
    return { ok: false, response: NextResponse.json({ error: 'Само администратор прави ревизия' }, { status: 403 }) }
  }
  return { ok: true, user: { id: user.id, name: profile.display_name || user.email || '' } }
}

export type RevisionCount = {
  id: string
  number: number
  storeId: string
  status: 'open' | 'applied' | 'cancelled'
  startedAt: string
  startedBy: string | null
  closedAt: string | null
  closedBy: string | null
  summary: { lines: number; changed: number; plus: number; minus: number } | null
}

export type RevisionData = {
  count: RevisionCount | null
  rows: RevisionRow[]
  recent: RevisionCount[]
  onWayShipments: { number: number; sentAt: string | null; units: number }[]
}

type Admin = ReturnType<typeof createAdminClient>
const from = (admin: Admin, table: string) => (admin.from as (t: string) => any)(table)

function toCount(c: any, names: Map<string, string>): RevisionCount {
  return {
    id: c.id,
    number: c.number,
    storeId: c.store_id,
    status: c.status,
    startedAt: c.started_at,
    startedBy: names.get(c.started_by) ?? null,
    closedAt: c.closed_at,
    closedBy: c.closed_by ? names.get(c.closed_by) ?? null : null,
    summary: c.summary ?? null,
  }
}

/** Everything the counting screen needs for one store. */
export async function loadRevision(storeId: string): Promise<RevisionData> {
  const admin = createAdminClient()

  const [products, batches, counts, users, sent] = await Promise.all([
    fetchAll<any>(() => from(admin, 'products')
      .select('id, name, barcode, internal_barcode, price, status, category:categories(name)')
      .order('id')),
    fetchAll<any>(() => from(admin, 'stock_batches')
      .select('product_id, quantity_remaining').eq('store_id', storeId).order('id')),
    from(admin, 'stock_counts').select('*').eq('store_id', storeId)
      .order('started_at', { ascending: false }).limit(6),
    from(admin, 'users').select('id, display_name, email'),
    from(admin, 'shipments').select('id, number, sent_at').eq('store_id', storeId).eq('status', 'sent'),
  ])
  if (counts.error) throw counts.error

  const names = new Map<string, string>()
  for (const u of users.data || []) names.set(u.id, u.display_name || u.email)

  const stock = new Map<string, number>()
  const inStore = new Set<string>()
  for (const b of batches) {
    inStore.add(b.product_id)
    stock.set(b.product_id, (stock.get(b.product_id) || 0) + Math.max(0, b.quantity_remaining || 0))
  }

  const sentRows = (sent.data || []) as { id: string; number: number; sent_at: string | null }[]
  const onWay = new Map<string, number>()
  const onWayShipments: RevisionData['onWayShipments'] = []
  if (sentRows.length) {
    const { data: lines } = await from(admin, 'shipment_lines')
      .select('shipment_id, product_id, qty').in('shipment_id', sentRows.map(s => s.id))
    const unitsBy = new Map<string, number>()
    for (const l of lines || []) {
      onWay.set(l.product_id, (onWay.get(l.product_id) || 0) + l.qty)
      unitsBy.set(l.shipment_id, (unitsBy.get(l.shipment_id) || 0) + l.qty)
    }
    for (const s of sentRows) onWayShipments.push({ number: s.number, sentAt: s.sent_at, units: unitsBy.get(s.id) || 0 })
  }

  const all = (counts.data || []) as any[]
  const open = all.find(c => c.status === 'open') || null
  const lineBy = new Map<string, any>()
  if (open) {
    const lines = await fetchAll<any>(() => from(admin, 'stock_count_lines')
      .select('product_id, counted_qty, system_qty, counted_at, counted_by').eq('count_id', open.id).order('id'))
    for (const l of lines) lineBy.set(l.product_id, l)
  }

  const rows: RevisionRow[] = []
  for (const p of products) {
    const s = stock.get(p.id) || 0
    const line = lineBy.get(p.id)
    // Inactive products only when the store still holds some or they were counted.
    if (p.status !== 'active' && s === 0 && !line) continue
    rows.push({
      id: p.id,
      name: p.name,
      barcode: p.barcode ?? null,
      internalBarcode: p.internal_barcode ?? null,
      category: p.category?.name ?? null,
      price: p.price == null ? null : Number(p.price),
      stock: s,
      onWay: onWay.get(p.id) || 0,
      inStore: inStore.has(p.id),
      inactive: p.status !== 'active',
      line: line ? {
        counted: line.counted_qty,
        expectedAtCount: line.system_qty,
        countedAt: line.counted_at,
        countedBy: names.get(line.counted_by) ?? null,
      } : null,
    })
  }

  return {
    count: open ? toCount(open, names) : null,
    rows,
    recent: all.filter(c => c.status !== 'open').slice(0, 5).map(c => toCount(c, names)),
    onWayShipments,
  }
}
