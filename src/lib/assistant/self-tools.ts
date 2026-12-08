/**
 * Tools for people who are not admins (seller, Офис, driver, accountant).
 *
 * "Only me" tools read about the person asking and nobody else: the person and
 * their store come from ctx.who (the session), and none of these tools takes a
 * person or a store from the model. Asking about a colleague simply has no tool.
 *
 * Офис tools show the Офис work (trips, shipments, requests, problems, stock)
 * the way the Офис screens do: without sales and without purchase prices.
 *
 * Everything here only reads.
 */
import { z } from 'zod'
import { fetchAll } from '@/lib/fetch-all'
import { sofiaDateTime } from '@/lib/date-utils'
import { leaveBalance, KIND_LABEL, STATUS_LABEL, type LeaveRow } from '@/lib/leave/leave'
import { LEAVE_COLS, getAllowances } from '@/lib/leave/data'
import { READ_TOOLS, rows, type AssistantTool, type ToolContext } from './tools'
import { clip, dateRange, money, one, searchTerm, timestampRange } from './util'
import type { Who } from './scope'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const when = (ts: string | null | undefined) => (ts ? sofiaDateTime(ts) : null)
const num6 = (p: string, n: number | null) => (n == null ? '' : `${p}-${String(n).padStart(6, '0')}`)

function me(ctx: ToolContext): Who | { error: string } {
  return ctx.who ?? { error: 'Не знам кой пита.' }
}
const noWho = (w: Who | { error: string }): w is { error: string } => 'error' in w

async function storeName(ctx: ToolContext, id: string | null): Promise<string | null> {
  if (!id) return null
  return (await ctx.names()).store(id)
}

// ---------------------------------------------------------------------------
// Only me
// ---------------------------------------------------------------------------

const mySales: AssistantTool = {
  name: 'my_sales',
  description:
    'МОИТЕ продажби (на човека, който пита) за период: оборот, бройки, по начин на плащане и по обект, ' +
    'и по избор редовете. Без анулираните (казва колко са). По подразбиране днес. Само неговите, никога на колега.',
  status: 'Гледам Вашите продажби…',
  schema: z.object({
    date_from: isoDate.optional().describe('ГГГГ-ММ-ДД; по подразбиране днес'),
    date_to: isoDate.optional().describe('ГГГГ-ММ-ДД; по подразбиране днес'),
    with_lines: z.boolean().default(false).describe('И отделните продажби (до 100, най-новите първи)'),
  }),
  async run(ctx, input) {
    const w = me(ctx); if (noWho(w)) return w
    const r = dateRange(input.date_from, input.date_to, { defaultDays: 1, maxDays: 93 })
    if ('error' in r) return r
    const list = await fetchAll<any>(() => (ctx.db.from('sales') as any)
      .select('id, created_at, sale_date, store_id, quantity, sale_price, payment_method, voided, product:products(name)')
      .eq('sold_by', w.userId).gte('sale_date', r.from).lte('sale_date', r.to)
      .order('created_at', { ascending: false }).order('id'))
    const nm = await ctx.names()
    const ok = list.filter(s => !s.voided)
    const sum = (xs: any[]) => money(xs.reduce((a, s) => a + s.quantity * Number(s.sale_price), 0))
    const group = (key: (s: any) => string) => {
      const m = new Map<string, any[]>()
      for (const s of ok) m.set(key(s), [...(m.get(key(s)) ?? []), s])
      return [...m.entries()].map(([k, xs]) => ({ name: k, revenue: sum(xs), units: xs.reduce((a, s) => a + s.quantity, 0) }))
    }
    return {
      who: w.name,
      period: r,
      revenue: sum(ok),
      units: ok.reduce((a, s) => a + s.quantity, 0),
      sale_lines: ok.length,
      voided_lines: list.length - ok.length,
      by_payment: group(s => (s.payment_method === 'card' ? 'карта' : 'в брой')),
      by_store: group(s => nm.store(s.store_id) ?? '—'),
      lines: input.with_lines ? ok.slice(0, 100).map(s => ({
        at: when(s.created_at), store: nm.store(s.store_id), product: one<any>(s.product)?.name ?? null,
        qty: s.quantity, price: Number(s.sale_price), payment: s.payment_method === 'card' ? 'карта' : 'в брой',
      })) : undefined,
    }
  },
}

const myStoreArrivals: AssistantTool = {
  name: 'my_store_arrivals',
  description:
    'Какво е дошло в МОЯ обект (обекта на човека, който пита): пратките от Офис с продуктите и бройките, ' +
    'кога са тръгнали и дали са приети. По подразбиране последните 14 дни.',
  status: 'Гледам какво е дошло при Вас…',
  schema: z.object({ days: z.number().int().min(1).max(92).default(14) }),
  async run(ctx, { days }) {
    const w = me(ctx); if (noWho(w)) return w
    if (!w.storeId) return { error: 'Нямате свой обект в Prody. Администратор може да го зададе.' }
    const r = dateRange(undefined, undefined, { defaultDays: days, maxDays: 92 })
    if ('error' in r) return r
    const { fromTs, toTs } = timestampRange(r)
    const list = await rows((ctx.db.from('shipments') as any)
      .select('number, status, box_count, sent_at, received_at, received_by, created_at, shipment_lines(qty, received_qty, product:products(name))')
      .eq('store_id', w.storeId).gte('created_at', fromTs).lt('created_at', toTs)
      .order('created_at', { ascending: false }).limit(60))
    return {
      store: await storeName(ctx, w.storeId),
      period: r,
      shipments: list.map((s: any) => ({
        shipment: num6('П', s.number), status: s.status, boxes: s.box_count,
        sent: when(s.sent_at), received: when(s.received_at), received_by_me: s.received_by === w.userId,
        items: (s.shipment_lines || []).map((l: any) => ({ product: one<any>(l.product)?.name ?? null, qty: l.qty, received: l.received_qty })),
      })),
    }
  },
}

const myRequests: AssistantTool = {
  name: 'my_requests',
  description: 'МОИТЕ заявки към Офис (направени от човека, който пита): продукт, бройки, статус и кога. По подразбиране последните 30 дни.',
  status: 'Гледам Вашите заявки…',
  schema: z.object({ days: z.number().int().min(1).max(185).default(30) }),
  async run(ctx, { days }) {
    const w = me(ctx); if (noWho(w)) return w
    const r = dateRange(undefined, undefined, { defaultDays: days, maxDays: 185 })
    if ('error' in r) return r
    const { fromTs, toTs } = timestampRange(r)
    const list = await rows((ctx.db.from('stock_requests') as any)
      .select('requested_qty, status, notes, created_at, accepted_at, in_transit_at, delivered_at, store_id, product:products(name)')
      .eq('requested_by', w.userId).gte('created_at', fromTs).lt('created_at', toTs)
      .order('created_at', { ascending: false }).limit(100))
    const nm = await ctx.names()
    return {
      period: r,
      requests: list.map((x: any) => ({
        product: one<any>(x.product)?.name ?? null, store: nm.store(x.store_id), qty: x.requested_qty, status: x.status,
        notes: clip(x.notes), created: when(x.created_at), accepted: when(x.accepted_at),
        on_the_way: when(x.in_transit_at), delivered: when(x.delivered_at),
      })),
    }
  },
}

const myLeave: AssistantTool = {
  name: 'my_leave',
  description: 'МОЯТ отпуск (на човека, който пита): колко дни има за годината, ползвани, предстоящи, чакащи одобрение и оставащи, и неговите молби.',
  status: 'Гледам Вашия отпуск…',
  schema: z.object({ year: z.number().int().min(2025).max(2100).optional() }),
  async run(ctx, input) {
    const w = me(ctx); if (noWho(w)) return w
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Sofia' }).format(new Date())
    const year = input.year ?? Number(today.slice(0, 4))
    const [leaves, allowances] = await Promise.all([
      fetchAll<LeaveRow>(() => (ctx.db.from('leave_requests') as any).select(LEAVE_COLS)
        .eq('user_id', w.userId).gte('end_date', `${year}-01-01`).lte('start_date', `${year}-12-31`).order('start_date').order('id')),
      getAllowances(ctx.db, w.userId),
    ])
    const b = leaveBalance(w.userId, year, leaves, allowances, today)
    const nm = await ctx.names()
    return {
      year,
      allowance_days: b.allowance, taken: b.taken, upcoming: b.upcoming, pending: b.pending, left: b.left,
      note: b.allowance == null ? 'Още няма въведени дни отпуск за годината. Питайте CEO.' : undefined,
      requests: leaves.map(l => ({
        from: l.start_date, to: l.end_date, kind: l.kind ? KIND_LABEL[l.kind] : null, status: STATUS_LABEL[l.status],
        substitute: nm.person(l.substitute_id), refuse_reason: clip(l.refuse_reason),
      })),
    }
  },
}

const myTrips: AssistantTool = {
  name: 'my_trips',
  description: 'МОИТЕ курсове като шофьор: номер, статус, кога тръгнах, пратките по обекти с кутиите и дали са приети. По подразбиране последните 14 дни.',
  status: 'Гледам Вашите курсове…',
  schema: z.object({ days: z.number().int().min(1).max(92).default(14) }),
  async run(ctx, { days }) {
    const w = me(ctx); if (noWho(w)) return w
    const r = dateRange(undefined, undefined, { defaultDays: days, maxDays: 92 })
    if ('error' in r) return r
    const { fromTs, toTs } = timestampRange(r)
    const list = await rows((ctx.db.from('trips') as any)
      .select('number, status, departed_at, completed_at, notes, created_at, shipments(number, status, store_id, box_count, received_at)')
      .eq('driver_id', w.userId).gte('created_at', fromTs).lt('created_at', toTs)
      .order('created_at', { ascending: false }).limit(50))
    const nm = await ctx.names()
    return {
      period: r,
      trips: list.map((t: any) => ({
        trip: num6('К', t.number), status: t.status, departed: when(t.departed_at), completed: when(t.completed_at), notes: clip(t.notes),
        shipments: (t.shipments || []).map((s: any) => ({
          shipment: num6('П', s.number), store: nm.store(s.store_id), boxes: s.box_count, status: s.status, received: when(s.received_at),
        })),
      })),
    }
  },
}

/** Name, price, barcode and how many there are in my store and in Офис. Never purchase prices. */
const productInfo: AssistantTool = {
  name: 'product_info',
  description:
    'Търси продукт по име или баркод: продажна цена, баркод, статус и колко бройки има в МОЯ обект и в Офис. ' +
    'Без доставни цени.',
  status: 'Търся продукта…',
  schema: z.object({ query: z.string().min(1), limit: z.number().int().min(1).max(20).default(10) }),
  async run(ctx, { query, limit }) {
    const w = me(ctx); if (noWho(w)) return w
    const q = searchTerm(query)
    if (!q) return { error: 'Празно търсене.' }
    const products = await rows((ctx.db.from('products') as any)
      .select('id, name, price, barcode, status')
      .or(`name.ilike.%${q}%,barcode.eq.${q},internal_barcode.eq.${q},sku.eq.${q}`)
      .eq('status', 'active').order('name').limit(limit))
    if (!products.length) return { count: 0, products: [] }
    const office = await officeStoreId(ctx)
    const stores = [w.storeId, office].filter(Boolean) as string[]
    const batches = stores.length ? await rows((ctx.db.from('stock_batches') as any)
      .select('product_id, store_id, quantity_remaining')
      .in('product_id', products.map((p: any) => p.id)).in('store_id', stores).gt('quantity_remaining', 0)) : []
    const qty = (pid: string, sid: string | null) => (sid ? batches.filter((b: any) => b.product_id === pid && b.store_id === sid).reduce((a: number, b: any) => a + b.quantity_remaining, 0) : null)
    return {
      my_store: await storeName(ctx, w.storeId),
      products: products.map((p: any) => ({
        id: p.id, name: p.name, price: Number(p.price), barcode: p.barcode, in_my_store: qty(p.id, w.storeId), in_office: qty(p.id, office),
      })),
    }
  },
}

async function officeStoreId(ctx: ToolContext): Promise<string | null> {
  const { data } = await (ctx.db.from('stores') as any).select('id, name').ilike('name', 'офис%').limit(1)
  return data?.[0]?.id ?? null
}

// ---------------------------------------------------------------------------
// Офис: the Офис screens' view, without sales and purchase prices.
// ---------------------------------------------------------------------------

const read = (name: string) => READ_TOOLS.find(t => t.name === name)!

const stores: AssistantTool = {
  name: 'stores',
  description: 'Списък на обектите (магазини и Офис) с id. За да намериш обект по име.',
  status: 'Гледам обектите…',
  schema: z.object({}),
  async run({ db }) {
    const list = await rows((db.from('stores') as any).select('id, name, is_active').order('name'))
    return { stores: list.map((s: any) => ({ id: s.id, name: s.name, active: s.is_active !== false })) }
  },
}

/** Same as store_stock, without the money. */
const officeStoreStock: AssistantTool = {
  name: 'store_stock',
  description: 'Какво има в един обект: продукти с бройки и минималното количество; по избор само под минимума или търсене по име. Без цени.',
  status: 'Гледам наличностите в обекта…',
  schema: read('store_stock').schema,
  async run(ctx, input) {
    const out: any = await read('store_stock').run(ctx, input)
    if (!out || out.error) return out
    delete out.value_at_cost_total
    out.products = (out.products || []).map(({ value_at_cost: _v, ...p }: any) => p)
    return out
  },
}

export const SELF_TOOLS = { mySales, myStoreArrivals, myRequests, myLeave, myTrips, productInfo }
export const OFFICE_TOOLS: AssistantTool[] = [
  stores, officeStoreStock, read('trips_and_shipments'), read('stock_requests'), read('problems'),
]
