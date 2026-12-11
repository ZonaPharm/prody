import { notFound } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { isUuid } from '@/lib/deliveries/api'
import { PROFILE_COLUMNS, profileFromRow, type SheetProfile } from '@/lib/labels/profiles'
import { LabelSheets, type PrintLabel } from '@/components/labels/label-sheets'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveryItemLabel, priceChangeLabel, productLabel } from '@/lib/labels/print-labels'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Етикети' }

const MAX_ITEMS = 300

/**
 * Labels for pre-cut A4 sheets. Two ways in:
 * - ?items= the delivery lines from "Етикетиране" (comma separated); each line starts
 *   with as many labels as it has units still without one;
 * - ?product= one product from the catalogue, starting with one label;
 * - ?prices= locations of price changes („Смени на цени“, comma separated): as many
 *   labels with the new price as units there.
 * The count, the sheet and the first free cell are set on the page. Printing never
 * marks anything as labelled. Outside the admin layout, so only the sheets print.
 */
export default async function LabelsPrintPage({ searchParams }: { searchParams: Promise<{ items?: string; product?: string; prices?: string }> }) {
  await requireDeliveriesAdmin()
  const { items, product, prices } = await searchParams
  const supabase = await createServerSupabaseClient()

  let labels: PrintLabel[]
  if (product !== undefined) {
    if (!isUuid(product)) notFound()
    labels = await readProduct(supabase, product)
  } else if (prices !== undefined) {
    const ids = [...new Set(prices.split(',').map(s => s.trim()).filter(isUuid))].slice(0, MAX_ITEMS)
    if (ids.length === 0) notFound()
    labels = await readPriceRows(supabase, ids)
  } else {
    const ids = [...new Set((items ?? '').split(',').map(s => s.trim()).filter(isUuid))].slice(0, MAX_ITEMS)
    if (ids.length === 0) notFound()
    labels = await readItems(supabase, ids)
  }
  if (labels.length === 0) notFound()

  // Saved paper profiles; until migration 20261111_label_sheet_profiles runs the table
  // is missing, and the page works with the built-in sheets only.
  let profiles: SheetProfile[] = []
  let profilesReady = true
  const prof = await (supabase as any).from('label_sheet_profiles').select(PROFILE_COLUMNS).order('name').limit(500)
  if (prof.error) {
    profilesReady = false
    console.error('label_sheet_profiles read failed:', JSON.stringify(prof.error))
  } else {
    profiles = (prof.data ?? []).map(profileFromRow)
  }

  return <LabelSheets labels={labels} initialProfiles={profiles} profilesReady={profilesReady} />
}

// Newest first; each next set leaves out a column a migration adds, so a database that
// has not had it yet still prints (without the label settings, the kind, the internal
// code): 20261204_product_importer, 20261202_product_label_options, 20261112_product_label_kind,
// _internal_barcode.
const PRODUCT_COLUMN_SETS = [
  'name, description, wp_short_description, wp_usage, wp_ingredients, wp_warnings, price, barcode, internal_barcode, sku, label_kind, label_options, importer',
  'name, description, wp_short_description, wp_usage, wp_ingredients, wp_warnings, price, barcode, internal_barcode, sku, label_kind, label_options',
  'name, description, wp_short_description, price, barcode, internal_barcode, sku, label_kind',
  'name, description, wp_short_description, price, barcode, sku',
]

/** Runs the read with each column set until one works (a missing column is 42703). */
async function readWithColumns(read: (cols: string) => Promise<{ data: any; error: any }>) {
  let res = await read(PRODUCT_COLUMN_SETS[0])
  for (let i = 1; i < PRODUCT_COLUMN_SETS.length && res.error?.code === '42703'; i++) res = await read(PRODUCT_COLUMN_SETS[i])
  if (res.error) throw new Error(res.error.message)
  return res.data
}

async function readProduct(supabase: any, id: string): Promise<PrintLabel[]> {
  const data = await readWithColumns(cols => supabase.from('products').select(`id, ${cols}`).eq('id', id).maybeSingle())
  return data ? [productLabel(data)] : []
}

/** Location rows of price changes (server-only tables), then their products as usual. */
async function readPriceRows(supabase: any, ids: string[]): Promise<PrintLabel[]> {
  const admin = createAdminClient() as any
  const { data: rows, error } = await admin.from('price_change_stores')
    .select('id, units, store:stores(name), change:price_changes(product_id, label_kind)').in('id', ids)
  if (error) throw new Error(error.message)
  const productIds = [...new Set((rows ?? []).map((r: any) => r.change?.product_id).filter(Boolean))] as string[]
  if (!productIds.length) return []
  const products = await readWithColumns(cols => supabase.from('products').select(`id, ${cols}`).in('id', productIds))
  const byId = new Map<string, any>((products ?? []).map((p: any) => [p.id, p]))
  // In the order asked (the screen lists them by store).
  const byRow = new Map<string, any>((rows ?? []).map((r: any) => [r.id, r]))
  return ids.flatMap(id => {
    const r = byRow.get(id)
    const p = r && byId.get(r.change?.product_id)
    return p ? [priceChangeLabel(p, r, r.store?.name ?? '', r.change?.label_kind)] : []
  })
}

async function readItems(supabase: any, ids: string[]): Promise<PrintLabel[]> {
  const read = (productCols: string) =>
    supabase
      .from('delivery_items')
      .select(
        'id, received_qty, labelled_qty, sort_order, ' +
          'delivery:deliveries!delivery_items_delivery_id_fkey(number), ' +
          `product:products(${productCols})`,
      )
      .in('id', ids)
  const data = await readWithColumns(read)
  const order = new Map(ids.map((id, i) => [id, i]))
  return ((data ?? []) as any[])
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map(deliveryItemLabel)
}
