import { notFound } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { isUuid } from '@/lib/deliveries/api'
import { PROFILE_COLUMNS, profileFromRow, type SheetProfile } from '@/lib/labels/profiles'
import { LabelSheets, type PrintLabel } from '@/components/labels/label-sheets'
import { deliveryItemLabel, productLabel } from '@/lib/labels/print-labels'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Етикети' }

const MAX_ITEMS = 300

/**
 * Labels for pre-cut A4 sheets. Two ways in:
 * - ?items= the delivery lines from "Етикетиране" (comma separated); each line starts
 *   with as many labels as it has units still without one;
 * - ?product= one product from the catalogue, starting with one label.
 * The count, the sheet and the first free cell are set on the page. Printing never
 * marks anything as labelled. Outside the admin layout, so only the sheets print.
 */
export default async function LabelsPrintPage({ searchParams }: { searchParams: Promise<{ items?: string; product?: string }> }) {
  await requireDeliveriesAdmin()
  const { items, product } = await searchParams
  const supabase = await createServerSupabaseClient()

  let labels: PrintLabel[]
  if (product !== undefined) {
    if (!isUuid(product)) notFound()
    labels = await readProduct(supabase, product)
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

const PRODUCT_COLUMNS = 'name, description, wp_short_description, price, barcode, internal_barcode, sku, label_kind'
// Until migrations 20261112_product_internal_barcode and _product_label_kind run there is
// no internal code and no kind: print full labels with what there is rather than fail.
const PRODUCT_COLUMNS_OLD = 'name, description, wp_short_description, price, barcode, sku'

async function readProduct(supabase: any, id: string): Promise<PrintLabel[]> {
  const read = (cols: string) => supabase.from('products').select(`id, ${cols}`).eq('id', id).maybeSingle()
  let { data, error } = await read(PRODUCT_COLUMNS)
  if (error?.code === '42703') ({ data, error } = await read(PRODUCT_COLUMNS_OLD))
  if (error) throw new Error(error.message)
  return data ? [productLabel(data)] : []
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
  let { data, error } = await read(PRODUCT_COLUMNS)
  if (error?.code === '42703') ({ data, error } = await read(PRODUCT_COLUMNS_OLD))
  if (error) throw new Error(error.message)
  const order = new Map(ids.map((id, i) => [id, i]))
  return ((data ?? []) as any[])
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map(deliveryItemLabel)
}
