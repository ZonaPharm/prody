/**
 * Finding a read document in Prody's own data: the supplier, the order (ПР),
 * the product of each line, and whether it was already processed.
 *
 * Products, best first: a link learnt from an earlier delivery of the same
 * supplier (inbox_product_links), the barcode, a product of the matched order
 * with a similar name, and last a guess by name (shown amber, to be checked).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchByIds } from '@/lib/fetch-all'
import { keyWords } from '@/lib/assistant/actions'
import { cleanEik, docKey, normalizeDocNumber, type MatchResult, type MatchedLine, type ReadDoc } from './types'
import { documentVatRate, unitCostWithVat } from './checks'
import { formatDeliveryNumber } from '@/lib/deliveries/format'

type Db = SupabaseClient<any, any, any>

const LEGAL = new Set(['еоод', 'оод', 'ад', 'еад', 'ет', 'сд', 'кд', 'ltd', 'eood', 'ood', 'ead', 'ad', 'gmbh', 'llc'])

/** A company name for comparing: lower case, no legal form, no quotes. */
export function normName(v: string | null | undefined): string {
  // \b does not see Cyrillic letters: split into words instead.
  return String(v ?? '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w && !LEGAL.has(w)).join(' ')
}

/** Words of a product name for comparing (3+ letters, or numbers with a unit). */
export function nameWords(v: string): Set<string> {
  return new Set(v.toLowerCase().replace(/[^\p{L}\p{N}.,]+/gu, ' ').split(' ').map(w => w.replace(/[.,]$/, '')).filter(w => w.length >= 3 || /\d/.test(w)))
}

/** How alike two product names are, 0..1 (share of the shorter name's words found in the other). */
export function similarity(a: string, b: string): number {
  const A = nameWords(a)
  const B = nameWords(b)
  if (!A.size || !B.size) return 0
  let common = 0
  for (const w of A) if (B.has(w) || [...B].some(x => x.length >= 5 && w.length >= 5 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))) common++
  return common / Math.min(A.size, B.size)
}

/** "ПР-000123", "PR 123", "поръчка 123" → 123. */
export function orderNumberOf(ref: string | null | undefined): number | null {
  const m = String(ref ?? '').match(/(?:пр|pr)\s*[-№#]?\s*0*(\d{1,9})/i)
  return m ? Number(m[1]) : null
}

type Supplier = { id: string; name: string; eik: string | null }

export async function findSupplier(db: Db, doc: ReadDoc, senderEmail: string | null): Promise<MatchResult['supplier']> {
  const { data: all } = await (db.from('suppliers') as any).select('id, name, eik').order('name')
  const list = (all ?? []) as Supplier[]
  const eik = cleanEik(doc.supplier.eik) ?? cleanEik(doc.supplier.vat_number)
  if (eik) {
    const hit = list.find(s => s.eik === eik)
    if (hit) return { ...hit, by: 'eik' }
  }
  if (senderEmail) {
    const { data } = await (db.from('inbox_senders') as any).select('supplier_id').eq('email', senderEmail).maybeSingle()
    const hit = data?.supplier_id ? list.find(s => s.id === data.supplier_id) : null
    if (hit) return { ...hit, by: 'sender' }
  }
  const name = normName(doc.supplier.name)
  if (name.length >= 3) {
    const hits = list.filter(s => {
      const n = normName(s.name)
      return n.length >= 3 && (name === n || name.includes(n) || n.includes(name))
    })
    if (hits.length === 1) return { ...hits[0], by: 'name' }
  }
  return null
}

type Product = { id: string; name: string; barcode: string | null; internal_barcode: string | null; cost_price: number | null }
const COLS = 'id, name, barcode, internal_barcode, cost_price'

export async function matchDocument(db: Db, doc: ReadDoc, opts: { senderEmail: string | null; documentId?: string | null; supplierId?: string | null; orderId?: string | null } ): Promise<MatchResult> {
  // A supplier chosen by a person wins over what was found.
  let supplier: MatchResult['supplier'] = null
  if (opts.supplierId) {
    const { data } = await (db.from('suppliers') as any).select('id, name, eik').eq('id', opts.supplierId).maybeSingle()
    if (data) supplier = { ...data, by: (data.eik && data.eik === cleanEik(doc.supplier.eik ?? doc.supplier.vat_number)) ? 'eik' : 'sender' }
  }
  if (!supplier) supplier = await findSupplier(db, doc, opts.senderEmail)

  const lines: MatchedLine[] = doc.lines.map((_, index) => ({
    index, product_id: null, product_name: null, match: 'none', candidates: [], last_cost: null, unit_cost: null, ordered_qty: null,
  }))
  const products = new Map<string, Product>()
  const remember = (p: Product) => { products.set(p.id, p); return p }

  // 1. Links learnt from earlier deliveries of this supplier.
  if (supplier) {
    const keys = [...new Set(doc.lines.flatMap(l => docKey(l)))]
    const links = keys.length
      ? await fetchByIds<any>(c => (db.from('inbox_product_links') as any).select('doc_key, product_id').eq('supplier_id', supplier!.id).in('doc_key', c), keys, 100)
      : []
    const byKey = new Map(links.map(l => [l.doc_key, l.product_id]))
    const ids = [...new Set(links.map(l => l.product_id))]
    const found = ids.length ? await fetchByIds<Product>(c => (db.from('products') as any).select(COLS).in('id', c), ids) : []
    for (const p of found) remember(p)
    doc.lines.forEach((l, i) => {
      const id = docKey(l).map(k => byKey.get(k)).find(pid => pid && products.has(pid))
      if (id) Object.assign(lines[i], { product_id: id, match: 'link' })
    })
  }

  // 2. Barcodes.
  const codes = [...new Set(doc.lines.map(l => l.barcode?.replace(/\s/g, '')).filter((c): c is string => !!c && c.length >= 6))]
  if (codes.length) {
    const [a, b] = await Promise.all([
      fetchByIds<Product>(c => (db.from('products') as any).select(COLS).in('barcode', c), codes),
      fetchByIds<Product>(c => (db.from('products') as any).select(COLS).in('internal_barcode', c), codes),
    ])
    const byCode = new Map<string, Product>()
    for (const p of [...a, ...b]) {
      remember(p)
      if (p.barcode) byCode.set(p.barcode.trim(), p)
      if (p.internal_barcode) byCode.set(p.internal_barcode.trim(), p)
    }
    doc.lines.forEach((l, i) => {
      if (lines[i].product_id) return
      const hit = l.barcode ? byCode.get(l.barcode.replace(/\s/g, '')) : null
      if (hit) Object.assign(lines[i], { product_id: hit.id, match: 'barcode' })
    })
  }

  // 3. The order (ПР): named on the document, chosen by a person, or the open order sharing most products.
  let order: MatchResult['order'] = null
  let orderItems: { product_id: string; quantity: number; name: string }[] = []
  if (supplier) {
    const { data: orders } = await (db.from('supplier_orders') as any)
      .select('id, number, status, delivery_id, created_at, delivery:deliveries!supplier_orders_delivery_id_fkey(status), items:supplier_order_items(product_id, quantity, product:products(id, name, barcode, internal_barcode, cost_price))')
      .eq('supplier_id', supplier.id)
      .in('status', ['sent', 'received'])
      .gte('created_at', new Date(Date.now() - 120 * 86_400_000).toISOString())
      .order('created_at', { ascending: false })
      .limit(30)
    const list = (orders ?? []) as any[]
    const named = orderNumberOf(doc.order_ref)
    const matched = new Set(lines.map(l => l.product_id).filter(Boolean))
    const score = (o: any) => (o.items ?? []).filter((it: any) => matched.has(it.product_id)).length
    let best: any = null
    if (opts.orderId) best = list.find(o => o.id === opts.orderId) ?? null
    if (!best && named != null) best = list.find(o => o.number === named) ?? null
    // An order whose delivery another document already filled is not offered again.
    const usedDeliveries = list.map(o => o.delivery_id).filter(Boolean)
    const { data: used } = usedDeliveries.length
      ? await (db.from('inbox_documents') as any).select('delivery_id').in('delivery_id', usedDeliveries).neq('id', opts.documentId ?? '00000000-0000-0000-0000-000000000000')
      : { data: [] }
    const taken = new Set((used ?? []).map((u: any) => u.delivery_id))
    if (!best) {
      // An order already turned into a finished delivery is not offered again.
      const open = list.filter(o => o.status === 'sent' || (o.status === 'received' && o.delivery_id && !taken.has(o.delivery_id) && (Array.isArray(o.delivery) ? o.delivery[0] : o.delivery)?.status === 'draft'))
      best = open.map(o => ({ o, s: score(o) })).filter(x => x.s > 0).sort((x, y) => y.s - x.s || (x.o.status === 'sent' ? -1 : 1))[0]?.o ?? null
    }
    if (best) {
      order = { id: best.id, number: best.number, status: best.status, delivery_id: best.delivery_id ?? null, overlap: score(best) }
      orderItems = (best.items ?? []).map((it: any) => {
        if (it.product) remember(it.product)
        return { product_id: it.product_id, quantity: it.quantity, name: it.product?.name ?? '' }
      })
      // Lines still without a product: a product of the order with a similar name.
      const taken = new Set(lines.map(l => l.product_id).filter(Boolean))
      doc.lines.forEach((l, i) => {
        if (lines[i].product_id) return
        const best = orderItems.filter(it => !taken.has(it.product_id))
          .map(it => ({ it, s: similarity(l.name, it.name) }))
          .sort((a, b) => b.s - a.s)[0]
        if (best && best.s >= 0.6) {
          Object.assign(lines[i], { product_id: best.it.product_id, match: 'order' })
          taken.add(best.it.product_id)
        }
      })
    }
  }

  // 4. A guess by name for what is left (a few searches at a time).
  const left = lines.filter(l => !l.product_id)
  for (let i = 0; i < left.length; i += 8) {
    await Promise.all(left.slice(i, i + 8).map(async l => {
      const name = doc.lines[l.index].name
      const words = keyWords(name)
      if (!words.length) return
      let q = (db.from('products') as any).select(COLS)
      for (const w of words) q = q.ilike('name', `%${w}%`)
      let { data } = await q.limit(5)
      if (!data?.length && words.length > 1) ({ data } = await (db.from('products') as any).select(COLS).ilike('name', `%${words[0]}%`).limit(5))
      const ranked = ((data ?? []) as Product[]).map(p => ({ p, s: similarity(name, p.name) })).sort((a, b) => b.s - a.s)
      l.candidates = ranked.slice(0, 3).map(x => ({ id: x.p.id, name: x.p.name }))
      for (const x of ranked) remember(x.p)
      if (ranked[0] && ranked[0].s >= 0.5) Object.assign(l, { product_id: ranked[0].p.id, match: 'name' })
    }))
  }

  // Names, last cost, price with VAT, ordered quantity.
  const vat = documentVatRate(doc)
  const ordered = new Map(orderItems.map(it => [it.product_id, it.quantity]))
  for (const l of lines) {
    const p = l.product_id ? products.get(l.product_id) : null
    l.product_name = p?.name ?? null
    l.last_cost = p?.cost_price != null ? Number(p.cost_price) : null
    l.unit_cost = unitCostWithVat(doc.lines[l.index], vat)
    l.ordered_qty = l.product_id ? (ordered.get(l.product_id) ?? null) : null
  }
  const onDoc = new Set(lines.map(l => l.product_id).filter(Boolean))
  const missing_from_doc = orderItems.filter(it => !onDoc.has(it.product_id)).map(it => ({ product_id: it.product_id, name: it.name, quantity: it.quantity }))

  return { supplier, order, lines, missing_from_doc, duplicate_of: await findDuplicate(db, doc, supplier?.id ?? null, opts.documentId ?? null) }
}

/** The same supplier's document with the same number already made into a delivery. */
async function findDuplicate(db: Db, doc: ReadDoc, supplierId: string | null, documentId: string | null): Promise<MatchResult['duplicate_of']> {
  const num = normalizeDocNumber(doc.number)
  if (!num || num.length < 3) return null
  let q = (db.from('inbox_documents') as any).select('id, doc_number, delivery_id, supplier_id, done_at').eq('status', 'done').ilike('doc_number', `%${num.slice(-6)}%`).limit(10)
  if (documentId) q = q.neq('id', documentId)
  const { data: docs } = await q
  const hit = (docs ?? []).find((d: any) => normalizeDocNumber(d.doc_number) === num && (!supplierId || !d.supplier_id || d.supplier_id === supplierId))
  if (hit) return { kind: 'inbox', id: hit.id, label: `входящ документ ${doc.number}, отбелязан като готов` }
  const { data: items } = await (db.from('delivery_items') as any)
    .select('doc_number, supplier_id, delivery:deliveries(id, number, status)')
    .ilike('doc_number', `%${num.slice(-6)}%`).limit(20)
  const d = (items ?? []).find((i: any) => normalizeDocNumber(i.doc_number) === num && (!supplierId || !i.supplier_id || i.supplier_id === supplierId)
    && (Array.isArray(i.delivery) ? i.delivery[0] : i.delivery)?.status !== 'cancelled')
  if (d) {
    const del = Array.isArray(d.delivery) ? d.delivery[0] : d.delivery
    return { kind: 'delivery', id: del.id, label: `доставка ${formatDeliveryNumber(del.number)} има ред с този номер на документ` }
  }
  return null
}
