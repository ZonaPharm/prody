import { describe, expect, it } from 'vitest'
import { dailyHints } from './daily-hints-data'

// A tiny in-memory stand-in for the Supabase client: enough of select/eq/gt/gte/lt/in/
// order/limit/range/upsert for dailyHints. `missing` makes a table answer like a
// database without migration 20261210_sales_hints.
type Row = Record<string, any>
function fakeDb(tables: Record<string, Row[]>, opts: { missing?: string[] } = {}) {
  const writes: Row[][] = []
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = []
    let cols: string[] | null = null
    const missing = opts.missing?.includes(table)
    const run = () => {
      if (missing) return { data: null, error: { code: '42P01', message: `relation "public.${table}" does not exist` } }
      if (cols && cols.some(c => c !== '*' && tables[table]?.[0] && !(c in tables[table][0]) && !(table === 'products' && c === 'sales_tip'))) {
        return { data: null, error: { code: '42703', message: 'column missing' } }
      }
      return { data: (tables[table] || []).filter(r => filters.every(f => f(r))), error: null }
    }
    const q: any = {
      select: (c: string) => { cols = c.split(',').map(s => s.trim()); return q },
      eq: (k: string, v: unknown) => { filters.push(r => r[k] === v); return q },
      gt: (k: string, v: any) => { filters.push(r => r[k] > v); return q },
      gte: (k: string, v: any) => { filters.push(r => r[k] >= v); return q },
      lt: (k: string, v: any) => { filters.push(r => r[k] < v); return q },
      in: (k: string, v: unknown[]) => { filters.push(r => v.includes(r[k])); return q },
      order: () => q,
      limit: () => q,
      range: (a: number, b: number) => {
        const r = run()
        return Promise.resolve(r.error ? r : { data: r.data!.slice(a, b + 1), error: null })
      },
      upsert: (rows: Row[]) => {
        if (missing) return Promise.resolve({ error: { code: '42P01', message: 'missing' } })
        writes.push(rows)
        const t = (tables[table] ||= [])
        for (const r of rows) if (!t.some(x => x.store_id === r.store_id && x.day === r.day && x.slot === r.slot)) t.push(r)
        return Promise.resolve({ error: null })
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    }
    return q
  }
  // RPCs answer from tables['rpc:<name>']; without one, like a database without the function.
  const rpc = (name: string) => {
    const key = `rpc:${name}`
    if (!(key in tables)) {
      const err = { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${name}` } }
      const q: any = { order: () => q, range: () => Promise.resolve(err), then: (res: any, rej?: any) => Promise.resolve(err).then(res, rej) }
      return q
    }
    return from(key).select('*')
  }
  return { db: { from, rpc }, writes }
}

const TODAY = '2026-12-05'
const S = 'store-1'
const old = '2026-09-01T08:00:00Z'

function base() {
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5']
  return {
    stock_batches: ids.map((id, i) => ({ id: `b${i}`, store_id: S, product_id: id, quantity_remaining: 2, created_at: old })),
    sales: [] as Row[],
    products: ids.map(id => ({ id, status: 'active', name: `Продукт ${id}`, price: 5, description: `Описание ${id}`, wp_short_description: null, wp_usage: null, sales_tip: id === 'p1' ? 'Предложете при кашлица.' : null })),
    product_images: [{ product_id: 'p1', url: 'https://x/p1.jpg', is_primary: true }],
    sales_hints: [] as Row[],
  }
}

describe('dailyHints', () => {
  it('picks 3, writes them for the store and gives the texts', async () => {
    const t = base()
    const { db, writes } = fakeDb(t)
    const out = await dailyHints(db, S, TODAY)
    expect(out).toHaveLength(3)
    expect(writes).toHaveLength(1)
    expect(writes[0].map(r => r.slot)).toEqual([1, 2, 3])
    const p1 = out.find(h => h.product_id === 'p1')
    if (p1) expect(p1).toMatchObject({ tip: 'Предложете при кашлица.', own_tip: true, image_url: 'https://x/p1.jpg', units: 2 })
    expect(out.every(h => h.tip)).toBe(true)
  })

  it('a second till the same day gets the same products and writes nothing', async () => {
    const t = base()
    const first = fakeDb(t)
    const a = await dailyHints(first.db, S, TODAY)
    const second = fakeDb(t)
    const b = await dailyHints(second.db, S, TODAY)
    expect(b.map(h => h.product_id)).toEqual(a.map(h => h.product_id))
    expect(second.writes).toHaveLength(0)
  })

  it('the next day shows the ones not shown yesterday', async () => {
    const t = base()
    t.sales_hints.push(...['p1', 'p2', 'p3'].map((id, i) => ({ store_id: S, day: '2026-12-04', slot: i + 1, product_id: id })))
    const { db } = fakeDb(t)
    const out = await dailyHints(db, S, TODAY)
    expect(out.map(h => h.product_id).slice(0, 2).sort()).toEqual(['p4', 'p5'])
  })

  it('leaves out products that sell in the store', async () => {
    const t = base()
    t.sales.push({ id: 's1', store_id: S, product_id: 'p1', quantity: 2, voided: false, sale_date: '2026-11-20' })
    const { db } = fakeDb(t)
    const out = await dailyHints(db, S, TODAY)
    expect(out.map(h => h.product_id)).not.toContain('p1')
  })

  it('works before the migration: no table, no writes, still 3', async () => {
    const t = base()
    const { db, writes } = fakeDb(t, { missing: ['sales_hints'] })
    const out = await dailyHints(db, S, TODAY)
    expect(out).toHaveLength(3)
    expect(writes).toHaveLength(0)
  })

  it('nothing when nothing stands', async () => {
    const t = base()
    t.stock_batches = t.stock_batches.map(b => ({ ...b, created_at: '2026-12-01T08:00:00Z' }))
    const { db } = fakeDb(t)
    expect(await dailyHints(db, S, TODAY)).toEqual([])
  })

  it('puts a product expiring within 60 days first, with its date', async () => {
    const t: any = base()
    t['rpc:expiring_stock'] = [
      { store_id: S, product_id: 'p5', expiry_date: '2026-12-31', lot_number: null, quantity: 1, cost: 1, auto: false, delivery_item_id: null },
      { store_id: S, product_id: 'p4', expiry_date: '2026-11-30', lot_number: null, quantity: 1, cost: 1, auto: false, delivery_item_id: null },
    ]
    t.expiry_checks = []
    const { db } = fakeDb(t)
    const out = await dailyHints(db, S, TODAY)
    expect(out[0]).toMatchObject({ product_id: 'p5', expiry_date: '2026-12-31', units: 2 })
    // Already past (p4) is not offered at all, not even as a slow product.
    expect(out.find(h => h.product_id === 'p4')).toBeUndefined()
    expect(out.filter(h => h.product_id !== 'p5').every(h => h.expiry_date === null)).toBe(true)
  })
})
