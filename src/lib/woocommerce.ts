/**
 * Minimal WooCommerce REST API v3 client.
 *
 * Only what pushing a product needs: create, update, and a way to ask whether
 * the shop is configured at all. Credentials come from the environment and are
 * never logged — an error from here carries WooCommerce's own message, not the
 * request that produced it.
 */

const BASE = process.env.WOOCOMMERCE_URL
const KEY = process.env.WOOCOMMERCE_CONSUMER_KEY
const SECRET = process.env.WOOCOMMERCE_CONSUMER_SECRET

export type WooProductInput = {
  name: string
  description?: string
  short_description?: string
  regular_price?: string
  sku?: string
  meta_data?: { key: string; value: string }[]
  categories?: { id: number }[]
  slug?: string
  images?: { id: number }[]
}

// Deliberately absent: stock_quantity and manage_stock. This shop runs every
// product with manage_stock false, and sending a quantity made a pushed
// product advertise stock it does not track. Prody remains the stock system.

export type WooProduct = {
  id: number
  name: string
  permalink: string
}

/** An Error carrying WooCommerce's HTTP status and error code, so callers can branch on them. */
export type WooError = Error & { status?: number; code?: string }

/** The shop's answer when the product id in an update no longer exists. */
export const WOO_INVALID_ID = 'woocommerce_rest_product_invalid_id'

/**
 * The shop's answer when a SKU is already taken.
 *
 * Reachable when recreating a product whose old record sits in the WordPress
 * trash: a trashed product keeps its SKU, so the create is refused even though
 * the product is invisible in the shop. No product in Prody carries a SKU
 * today, which is why this has not been seen — it waits for the first one.
 */
export const WOO_DUPLICATE_SKU = 'product_invalid_sku'

export function isWooConfigured(): boolean {
  return Boolean(BASE && KEY && SECRET)
}

function authHeader(): string {
  // WooCommerce accepts basic auth over HTTPS; the key pair is the credential.
  return 'Basic ' + Buffer.from(`${KEY}:${SECRET}`).toString('base64')
}

async function request(path: string, method: 'POST' | 'PUT', body: unknown): Promise<WooProduct> {
  if (!isWooConfigured()) {
    throw new Error('WooCommerce не е настроен (липсват WOOCOMMERCE_URL, WOOCOMMERCE_CONSUMER_KEY или WOOCOMMERCE_CONSUMER_SECRET)')
  }

  const res = await fetch(`${BASE!.replace(/\/$/, '')}/wp-json/wc/v3${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader(),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })

  const text = await res.text()

  if (!res.ok) {
    // Surface WooCommerce's own message rather than a generic failure: the
    // difference between a bad credential and a rejected field matters to
    // whoever is looking at the screen.
    let detail = text.slice(0, 300)
    let code: string | undefined
    try {
      const parsed = JSON.parse(text)
      if (parsed?.message) detail = parsed.message
      if (typeof parsed?.code === 'string') code = parsed.code
    } catch { /* keep the raw text */ }
    // Status and code travel as fields, not only inside the message: a caller
    // needs to tell "the shop record is gone" from every other refusal, and
    // parsing that back out of Bulgarian prose would be brittle. The code
    // matters more than the status here — updating a deleted product answers
    // 400 with woocommerce_rest_product_invalid_id, not the 404 that fetching
    // the same id gives. Verified against the live shop.
    const error = new Error(`WooCommerce отказа (${res.status}): ${detail}`) as WooError
    error.status = res.status
    error.code = code
    throw error
  }

  return JSON.parse(text) as WooProduct
}

export async function createProduct(input: WooProductInput): Promise<WooProduct> {
  return request('/products', 'POST', input)
}

export async function updateProduct(id: number, input: WooProductInput): Promise<WooProduct> {
  return request(`/products/${id}`, 'PUT', input)
}

/**
 * What the shop currently holds for a product id.
 *
 * 'gone' covers both a deleted record and one sitting in the trash. Deleting a
 * product in WordPress trashes it rather than removing it, and WooCommerce
 * keeps answering for a trashed product — so an update against it succeeds
 * while the product is invisible in the shop. Treating trashed as gone lets
 * the caller recreate it, instead of silently updating a record nobody can see.
 */
export type ShopProductState =
  | { state: 'gone' }
  | { state: 'live'; hasImage: boolean }

export async function getProductState(id: number): Promise<ShopProductState> {
  if (!isWooConfigured()) return { state: 'gone' }

  const res = await fetch(
    `${BASE!.replace(/\/$/, '')}/wp-json/wc/v3/products/${id}?_fields=id,status,images`,
    { headers: { Authorization: authHeader() }, signal: AbortSignal.timeout(10000) },
  )

  // A removed product answers 404 with woocommerce_rest_product_invalid_id.
  if (res.status === 404) return { state: 'gone' }
  if (!res.ok) throw new Error(`WooCommerce отказа (${res.status})`)

  const body = await res.json() as { status?: string; images?: unknown[] }

  if (body.status === 'trash') return { state: 'gone' }

  return {
    state: 'live',
    hasImage: Array.isArray(body.images) && body.images.length > 0,
  }
}

// ---------------------------------------------------------------------------
// Наличности към сайта (src/lib/shop-stock): read every product's stock fields,
// then set stock_status in batches. Nothing else on a product is sent.
// ---------------------------------------------------------------------------

export type ShopStockItem = {
  id: number
  name: string
  status: string
  type: string
  manage_stock: boolean | null
  stock_status: string
}

function apiUrl(path: string): string {
  return `${BASE!.replace(/\/$/, '')}/wp-json/wc/v3${path}`
}

async function wooError(res: Response): Promise<WooError> {
  const text = await res.text().catch(() => '')
  let detail = text.slice(0, 300)
  let code: string | undefined
  try {
    const parsed = JSON.parse(text)
    if (parsed?.message) detail = parsed.message
    if (typeof parsed?.code === 'string') code = parsed.code
  } catch { /* keep the raw text */ }
  const error = new Error(`WooCommerce отказа (${res.status}): ${detail}`) as WooError
  error.status = res.status
  error.code = code
  return error
}

/** The most pages read (100 products each): a guard, the shop has under a hundred. */
const MAX_PAGES = 30

/** Every product on the shop, any status, with only the fields stock needs. */
export async function listShopStock(fetchImpl: typeof fetch = fetch): Promise<ShopStockItem[]> {
  if (!isWooConfigured()) throw new Error('WooCommerce не е настроен')
  const out: ShopStockItem[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetchImpl(
      apiUrl(`/products?status=any&per_page=100&page=${page}&orderby=id&order=asc&_fields=id,name,status,type,manage_stock,stock_status`),
      { headers: { Authorization: authHeader() }, signal: AbortSignal.timeout(20000), cache: 'no-store' },
    )
    if (!res.ok) throw await wooError(res)
    const rows = await res.json() as any[]
    for (const r of rows) {
      out.push({
        id: Number(r.id),
        name: String(r.name ?? ''),
        status: String(r.status ?? ''),
        type: String(r.type ?? ''),
        manage_stock: r.manage_stock === true ? true : r.manage_stock === false ? false : null,
        stock_status: String(r.stock_status ?? ''),
      })
    }
    const totalPages = Number(res.headers.get('x-wp-totalpages') || '1')
    if (rows.length < 100 || page >= totalPages) break
  }
  return out
}

/** WooCommerce takes at most 100 objects in one batch request. */
export const BATCH_SIZE = 100

export type StockStatusUpdate = { id: number; stock_status: 'instock' | 'outofstock' }
export type BatchResult = { ok: number[]; failed: { id: number; error: string }[] }

/**
 * Sets stock_status on the given products, 100 at a time. A batch the shop
 * refuses as a whole marks all its ids failed and the next batch still goes;
 * an item the shop refuses inside a batch comes back with an error of its own.
 */
export async function batchSetStockStatus(updates: StockStatusUpdate[], fetchImpl: typeof fetch = fetch): Promise<BatchResult> {
  if (!isWooConfigured()) throw new Error('WooCommerce не е настроен')
  const result: BatchResult = { ok: [], failed: [] }
  for (let i = 0; i < updates.length; i += BATCH_SIZE) {
    const chunk = updates.slice(i, i + BATCH_SIZE)
    let res: Response
    try {
      res = await fetchImpl(apiUrl('/products/batch'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader() },
        // Only id and stock_status: price, name and the rest stay as the shop has them.
        body: JSON.stringify({ update: chunk.map(u => ({ id: u.id, stock_status: u.stock_status })) }),
        signal: AbortSignal.timeout(45000),
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      for (const u of chunk) result.failed.push({ id: u.id, error: `Сайтът не отговори: ${msg}` })
      continue
    }
    if (!res.ok) {
      const err = await wooError(res)
      for (const u of chunk) result.failed.push({ id: u.id, error: err.message })
      continue
    }
    const body = await res.json().catch(() => ({})) as { update?: any[] }
    const answered = new Map<number, any>()
    // A refused item comes back as { id, error: { code, message } }.
    for (const item of body.update ?? []) if (item && item.id != null) answered.set(Number(item.id), item)
    for (const u of chunk) {
      const item = answered.get(u.id)
      if (!item) result.failed.push({ id: u.id, error: 'Сайтът не върна отговор за този продукт' })
      else if (item.error) result.failed.push({ id: u.id, error: String(item.error.message || item.error.code || 'отказан') })
      else if (item.stock_status && item.stock_status !== u.stock_status) {
        result.failed.push({ id: u.id, error: `Сайтът го остави „${item.stock_status}“` })
      } else result.ok.push(u.id)
    }
  }
  return result
}
