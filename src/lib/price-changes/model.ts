/**
 * Смяна на цена (Владимир, 2026-12-11): when a product's price changes, every
 * location holding it learns the new price („Разбрах“), and, if chosen, Офис
 * prints new labels for the units there and sends them (stores cannot print).
 *
 * The database writes the change and the locations (migration
 * 20270107_price_changes); these pure functions say where each location stands
 * and make the „Задачи“ cards. Reads: src/lib/price-changes/data.ts.
 *
 *   change → „Разбрах“ in every store (each seller)
 *          → (new labels chosen) Офис prints → sends with a shipment / separately
 *          → the store swaps them: „Сменени“ (Офис swaps its own after printing)
 */

import type { Task } from '@/lib/deliveries/tasks'
import { formatMoney } from '@/lib/deliveries/format'
import { listText } from '@/lib/deliveries/notify-text'

/**
 * What happens with the stickers (Владимир, 11.12):
 * - labels: Офис prints new labels for every location and sends them; the till sells
 *   at the new price at once;
 * - sellout: the units in each store at the change sell at the old price until that
 *   many are sold there (the till charges it, store_price in the database); Офис
 *   relabels its own;
 * - now: the new price at once, the old stickers stay and are followed until sold.
 * null: a price written outside the form (AI, import): an admin chooses afterwards.
 */
export type Mode = 'labels' | 'sellout' | 'now'

/** waiting: proposed, the CEO approves or rejects; applied: in effect. */
export type Status = 'waiting' | 'applied' | 'rejected' | 'cancelled'

export const MODE_TEXT: Record<Mode, { title: string; short: string; detail: string }> = {
  labels: {
    title: 'Нови етикети',
    short: 'нови етикети',
    detail: 'Офисът печата нови етикети за всички бройки и ги праща. Магазините ги сменят. Касата продава на новата цена веднага.',
  },
  sellout: {
    title: 'До изчерпване',
    short: 'до изчерпване',
    detail: 'Бройките в магазините се продават на старата цена, докато свършат. Новата стока е на новата цена. Офисът сменя етикетите на своите бройки.',
  },
  now: {
    title: 'Веднага, без нови етикети',
    short: 'веднага, стари етикети',
    detail: 'Новата цена важи веднага. Старите етикети остават и Prody следи бройките с тях, докато се продадат.',
  },
}

/**
 * Which changes wait for the CEO before they take effect (Владимир, 11.12). A change
 * the CEO makes takes effect at once.
 */
export const CEO_APPROVES: 'all' | 'now' = 'all'

export function needsCeo(mode: Mode, proposerIsCeo: boolean): boolean {
  if (proposerIsCeo) return false
  return CEO_APPROVES === 'all' || mode === 'now'
}

export type ChangeRow = {
  id: string
  product_id: string
  old_price: number | string | null
  new_price: number | string | null
  label_kind: string | null
  mode: Mode | null
  status: Status
  changed_by: string | null
  changed_at: string
  approved_by: string | null
  approved_at: string | null
  rejected_by?: string | null
  rejected_at?: string | null
  note?: string | null
  closed_at: string | null
  closed_reason: string | null
  /** „Готов“ product: the admin's answer whether a price is stuck on the units (null = not asked). */
  sticker_said?: boolean | null
}

export type StoreRow = {
  id: string
  change_id: string
  store_id: string
  units: number
  warehouse: boolean
  printed_at: string | null
  printed_by: string | null
  sent_at: string | null
  sent_by: string | null
  sent_how: 'shipment' | 'separate' | null
  sent_shipment_id: string | null
  done_at: string | null
  done_by: string | null
}

export type AckRow = { store_row_id: string; user_id: string; acked_at: string }

/** Every seller of the store presses „Разбрах“ themselves (Владимир's choice, 11.12). */
export const ACK_EACH_PERSON = true

/** The notice asks for „Разбрах“ for this many days after the change; later it only shows. */
export const ACK_DAYS = 30

/** Where a location is on the relabel path. */
export type Step = 'none' | 'print' | 'send' | 'swap' | 'done'

export const num = (v: number | string | null | undefined): number | null =>
  v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v)

type LabelSide = Pick<ChangeRow, 'mode' | 'label_kind' | 'status' | 'closed_at'>

/**
 * New labels are printed for this location: the product has a sticker, the change
 * is in effect, and either every location gets them ('labels') or it is Офис, which
 * relabels its own when the stores sell out ('sellout').
 */
export function needsLabels(c: LabelSide, r: Pick<StoreRow, 'warehouse'>): boolean {
  if (c.label_kind === 'none' || c.status !== 'applied' || c.closed_at) return false
  return c.mode === 'labels' || (c.mode === 'sellout' && r.warehouse)
}

export function rowStep(c: LabelSide, r: Pick<StoreRow, 'warehouse' | 'printed_at' | 'sent_at' | 'done_at'>): Step {
  if (!needsLabels(c, r)) return r.done_at ? 'done' : 'none'
  if (r.done_at) return 'done'
  if (!r.printed_at) return 'print'
  if (r.warehouse) return 'swap'
  if (!r.sent_at) return 'send'
  return 'swap'
}

/** „12,90 € → 14,50 €“. */
export function priceText(c: Pick<ChangeRow, 'old_price' | 'new_price'>): string {
  return `${formatMoney(num(c.old_price))} → ${formatMoney(num(c.new_price))}`
}

/** Up or down, for the colour and the words. */
export function direction(c: Pick<ChangeRow, 'old_price' | 'new_price'>): 'up' | 'down' | 'same' {
  const o = num(c.old_price), n = num(c.new_price)
  if (o == null || n == null || o === n) return 'same'
  return n > o ? 'up' : 'down'
}

function daysSince(iso: string, now: number): number {
  return (now - Date.parse(iso)) / 86_400_000
}

/**
 * Asks this person for „Разбрах“: an open change, a store (not Офис), within
 * ACK_DAYS, made after the person's account (new people do not get old ones),
 * and not acknowledged yet (by them, or by anyone when one per store is enough).
 */
export function needsAck(
  c: Pick<ChangeRow, 'closed_at' | 'changed_at' | 'status'>,
  r: Pick<StoreRow, 'id' | 'warehouse'>,
  acks: Pick<AckRow, 'store_row_id' | 'user_id'>[],
  userId: string,
  now: number,
  userSince?: string | null,
): boolean {
  if (c.status !== 'applied' || c.closed_at || r.warehouse) return false
  if (daysSince(c.changed_at, now) > ACK_DAYS) return false
  if (userSince && Date.parse(userSince) > Date.parse(c.changed_at)) return false
  const mine = acks.filter(a => a.store_row_id === r.id)
  return ACK_EACH_PERSON ? !mine.some(a => a.user_id === userId) : mine.length === 0
}

/** One location of one change, with what the screens need. */
export type Item = {
  rowId: string
  changeId: string
  productId: string
  name: string
  storeId: string
  store: string
  warehouse: boolean
  units: number
  oldPrice: number | null
  newPrice: number | null
  changedAt: string
  changedBy: string | null
  mode: Mode | null
  status: Status
  labelKind: string | null
  step: Step
  /** Units here still with the old price on them (price_old_units); null when not read. */
  left: number | null
  /** This person still has to press „Разбрах“. */
  ackMine: boolean
  /** Who pressed „Разбрах“ here. */
  ackedBy: string[]
  open: boolean
  printedAt: string | null
  sentAt: string | null
  sentHow: StoreRow['sent_how']
  doneAt: string | null
  doneBy: string | null
}

export type Names = { products: Map<string, string>; stores: Map<string, string>; users: Map<string, string> }

export function toItems(
  changes: ChangeRow[],
  rows: StoreRow[],
  acks: AckRow[],
  names: Names,
  viewer: { id: string; since?: string | null },
  now: number,
  left: Map<string, number> = new Map(),
): Item[] {
  const byId = new Map(changes.map(c => [c.id, c]))
  const items: Item[] = []
  for (const r of rows) {
    const c = byId.get(r.change_id)
    if (!c) continue
    items.push({
      rowId: r.id,
      changeId: c.id,
      productId: c.product_id,
      name: names.products.get(c.product_id) ?? 'Продукт',
      storeId: r.store_id,
      store: names.stores.get(r.store_id) ?? '—',
      warehouse: r.warehouse,
      units: r.units,
      oldPrice: num(c.old_price),
      newPrice: num(c.new_price),
      changedAt: c.changed_at,
      changedBy: c.changed_by ? names.users.get(c.changed_by) ?? null : null,
      mode: c.mode,
      status: c.status,
      labelKind: c.label_kind,
      step: rowStep(c, r),
      left: left.has(r.id) ? left.get(r.id)! : null,
      ackMine: needsAck(c, r, acks, viewer.id, now, viewer.since),
      ackedBy: acks.filter(a => a.store_row_id === r.id).map(a => names.users.get(a.user_id) ?? '—'),
      open: !c.closed_at,
      printedAt: r.printed_at,
      sentAt: r.sent_at,
      sentHow: r.sent_how,
      doneAt: r.done_at,
      doneBy: r.done_by ? names.users.get(r.done_by) ?? null : null,
    })
  }
  return items.sort((a, b) => b.changedAt.localeCompare(a.changedAt) || a.name.localeCompare(b.name, 'bg'))
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

const products = (n: number) => plural(n, 'продукт', 'продукта')
const sum = (items: Item[]) => items.reduce((s, i) => s + i.units, 0)
const line = (i: Item) => `${i.name}: ${formatMoney(i.oldPrice)} → ${formatMoney(i.newPrice)}`
const unitLine = (i: Item) => `${i.name}: ${i.units} бр. по ${formatMoney(i.newPrice)}`

/** The words for the store about one new price, by what happens with the stickers. */
export function storeLine(i: Pick<Item, 'mode' | 'oldPrice' | 'newPrice' | 'units' | 'left' | 'labelKind'>): string {
  const left = i.left ?? i.units
  if (i.labelKind === 'none') return 'Продуктът е без етикет: касата продава на новата цена.'
  if (i.mode === 'sellout') {
    return left > 0
      ? `Старите ${left} бр. се продават на старата цена ${formatMoney(i.oldPrice)}, касата я смята сама. Новата стока е на ${formatMoney(i.newPrice)}.`
      : `Старите бройки свършиха: касата продава на ${formatMoney(i.newPrice)}.`
  }
  if (i.mode === 'labels') return `Касата продава на ${formatMoney(i.newPrice)}. Идват нови етикети от Офиса: дотогава кажете на клиента новата цена.`
  return `Касата продава на ${formatMoney(i.newPrice)}. Етикетите остават стари: кажете на клиента новата цена.`
}

/** The store's cards: the new prices to acknowledge, the labels to swap, the labels on the way. */
export function storeTasks(items: Item[], store: { id: string; name: string }, href: string): Task[] {
  const here = items.filter(i => i.storeId === store.id && i.open && i.status === 'applied')
  const tasks: Task[] = []
  const ack = here.filter(i => i.ackMine)
  if (ack.length) {
    tasks.push({
      key: `price-store-ack-${store.id}`, tone: 'do', icon: 'tag', label: 'Нова цена',
      title: ack.length === 1 ? `Нова цена: ${ack[0].name}` : `Нови цени: ${products(ack.length)}`,
      detail: ack.length === 1 ? `${storeLine(ack[0])} Натиснете „Разбрах“.` : 'Вижте какво става с всеки продукт и натиснете „Разбрах“.',
      items: ack.slice(0, 5).map(line), href, cta: 'Разбрах',
    })
  }
  const swap = here.filter(i => i.step === 'swap')
  if (swap.length) {
    tasks.push({
      key: `price-store-swap-${store.id}`, tone: 'do', icon: 'tag', label: 'Нови етикети',
      title: `Сменете етикетите: ${products(swap.length)} (${sum(swap)} бр.)`,
      detail: 'Новите етикети са изпратени от Офиса. Залепете ги върху старите и натиснете „Сменени“.',
      items: swap.slice(0, 5).map(unitLine), href, cta: 'Отвори',
    })
  }
  const coming = here.filter(i => i.step === 'print' || i.step === 'send')
  if (coming.length) {
    tasks.push({
      key: `price-store-coming-${store.id}`, tone: 'coming', icon: 'tag', label: 'Нови етикети',
      title: `Идват нови етикети: ${products(coming.length)}`,
      detail: 'Офисът ги печата и ги праща с пратка. Дотогава касата продава на новата цена.',
      items: coming.slice(0, 5).map(line), href,
    })
  }
  return tasks
}

/** Офис: what to print, what to send to which store, its own labels to swap. */
export function officeTasks(items: Item[], href: string): Task[] {
  const open = items.filter(i => i.open)
  const tasks: Task[] = []
  const print = open.filter(i => i.step === 'print')
  if (print.length) {
    const prods = new Set(print.map(i => i.productId)).size
    tasks.push({
      key: 'price-office-print', tone: 'do', icon: 'tag', label: 'Нови цени',
      title: `Отпечатайте нови цени: ${products(prods)}, ${sum(print)} бр.`,
      detail: 'Етикетите са с новата цена, по бройките във всеки обект.',
      items: [...new Set(print.map(i => i.store))].slice(0, 5).map(s => `${s}: ${sum(print.filter(i => i.store === s))} бр.`),
      href: `${href}#print`, cta: 'Печатай',
    })
  }
  const send = open.filter(i => i.step === 'send')
  if (send.length) {
    const stores = [...new Set(send.map(i => i.store))]
    tasks.push({
      key: 'price-office-send', tone: 'do', icon: 'truck', label: 'Нови цени',
      title: `Изпратете новите етикети до ${listText(stores)}`,
      detail: 'Сложете ги в най-близката пратка до магазина (при опаковането) или ги изпратете отделно.',
      items: stores.slice(0, 5).map(s => `${s}: ${sum(send.filter(i => i.store === s))} бр.`),
      href: `${href}#send`, cta: 'Отвори',
    })
  }
  const swap = open.filter(i => i.step === 'swap' && i.warehouse)
  if (swap.length) {
    tasks.push({
      key: 'price-office-swap', tone: 'do', icon: 'tag', label: 'Нови цени',
      title: `Сменете етикетите в Офиса: ${products(swap.length)} (${sum(swap)} бр.)`,
      items: swap.slice(0, 5).map(unitLine), href: `${href}#office`, cta: 'Отвори',
    })
  }
  return tasks
}

type Decide = Pick<ChangeRow, 'id' | 'mode' | 'status' | 'closed_at' | 'label_kind'>

/** Admins: changes in effect with no choice yet (price written outside the form). */
export function adminTasks(changes: Decide[], items: Pick<Item, 'changeId'>[], href: string): Task[] {
  // Only where some location had units: a product without stock has no stickers.
  const held = new Set(items.map(i => i.changeId))
  const choose = changes.filter(c => !c.closed_at && c.status === 'applied' && c.mode == null && c.label_kind !== 'none' && held.has(c.id))
  if (!choose.length) return []
  return [{
    key: 'price-admin-choose', tone: 'do', icon: 'tag', label: 'Нови цени',
    title: `Изберете какво става с етикетите: ${plural(choose.length, 'смяна на цена', 'смени на цени')}`,
    detail: 'Цената е сменена извън каталога (AI или импорт). Изберете: нови етикети, до изчерпване или веднага.',
    href: `${href}#changes`, cta: 'Избери',
  }]
}

/** The CEO: proposals waiting for approval. */
export function ceoTasks(changes: Decide[], href: string): Task[] {
  const waiting = changes.filter(c => c.status === 'waiting')
  if (!waiting.length) return []
  return [{
    key: 'price-ceo-approve', tone: 'do', icon: 'tag', label: 'Нови цени',
    title: `Одобрете ${plural(waiting.length, 'нова цена', 'нови цени')}`,
    detail: 'Докато не одобрите, касата продава на старата цена.',
    href: `${href}#approve`, cta: 'Одобри',
  }]
}

/** Who may press what on one location row. */
export function mayOnRow(
  person: { admin: boolean; office: boolean; storeId: string | null },
  row: Pick<StoreRow, 'store_id' | 'warehouse'>,
  action: 'ack' | 'print' | 'send' | 'done',
): boolean {
  // „Разбрах“ is the person's own word: anyone, at any store's till (covering
  // for a colleague too); Офис has no notice.
  if (action === 'ack') return !row.warehouse
  if (person.admin) return true
  if (action === 'print' || action === 'send') return person.office
  if (row.warehouse) return person.office
  return !!person.storeId && person.storeId === row.store_id
}

/** The words after a price change is proposed or put in effect, for „Какво следва“. */
export function afterProposal(p: { mode: Mode; waiting: boolean; name: string; stores: string[]; warehouse: boolean; noPrice?: boolean }) {
  const shops = p.stores.length ? `Продавачите в ${listText(p.stores)}` : 'Магазините'
  const next: { who: string; what: string }[] = []
  if (p.waiting) next.push({ who: 'CEO', what: 'одобрява новата цена (дотогава касата продава на старата)' })
  next.push({ who: shops, what: 'виждат новата цена в касата и натискат „Разбрах“' })
  if (p.noPrice) {
    // „Готов“ product with no price on the units: the till is all there is.
  } else if (p.mode === 'labels') {
    next.push({ who: 'Офис', what: 'печата новите етикети и ги праща с пратка' })
    next.push({ who: shops, what: 'сменят етикетите и натискат „Сменени“' })
  } else if (p.mode === 'sellout') {
    next.push({ who: shops, what: 'продават старите бройки на старата цена, докато свършат' })
    if (p.warehouse) next.push({ who: 'Офис', what: 'сменя етикетите на своите бройки' })
  } else {
    next.push({ who: 'CEO', what: 'вижда бройките със стар етикет на „Развитие“, докато се продадат' })
  }
  return {
    title: p.waiting ? 'Новата цена чака одобрение' : 'Новата цена е в сила',
    done: `${p.name}: ${p.noPrice ? 'на бройките няма цена, сменя се само в касата' : MODE_TEXT[p.mode].title.toLowerCase()}.`,
    next,
  }
}

/** One location with units still at the old price, named, for „Развитие“ and „Смени на цени“. */
export type OldLine = {
  rowId: string
  productId: string
  name: string
  store: string
  warehouse: boolean
  mode: Mode | null
  oldPrice: number | null
  newPrice: number | null
  left: number
  /** The sticker shows a price the till does not charge (not „До изчерпване“ in a store). */
  wrong: boolean
}

export type OldSummary = {
  lines: OldLine[]
  /** Units whose sticker shows a price the till does not charge. */
  wrong: { products: number; units: number }
  /** Units sold at the old price on purpose („До изчерпване“). */
  sellout: { products: number; units: number }
}

/** The CEO's and admins' view: what is still at the old price, where and how many. */
export function oldSummary(lines: OldLine[]): OldSummary {
  const part = (xs: OldLine[]) => ({ products: new Set(xs.map(l => l.productId)).size, units: xs.reduce((s, l) => s + l.left, 0) })
  const sorted = [...lines].sort((a, b) => Number(b.wrong) - Number(a.wrong) || b.left - a.left || a.name.localeCompare(b.name, 'bg'))
  return { lines: sorted, wrong: part(lines.filter(l => l.wrong)), sellout: part(lines.filter(l => !l.wrong)) }
}
