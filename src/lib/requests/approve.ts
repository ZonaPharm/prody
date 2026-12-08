/**
 * Approving a store's request (Владимир, 2026-12-08): „след като администратор
 * провери заявката директно да се генерира курс ако всичко е налично или не се
 * промени бройката на заявеното“.
 *
 * The decision itself is made in the database (approve_requests, migration
 * 20261222_request_auto_trip.sql) under locks. What lives here is the same rule
 * for the screen, so the admin sees before pressing „Одобри“ whether the trip will
 * be made by itself, and the words for the answer.
 */

export type ApproveMode = 'auto' | 'trip'

export type ApproveLine = {
  id: string
  product_id: string
  product_name: string
  /** What the store asked for. */
  requested: number
  /** What the admin approves (the same unless they changed it). */
  qty: number
}

export type ShortLine = { product_id: string; name: string; want: number; free: number }

export type ApprovePreview = {
  /** The admin changed at least one number. */
  changed: boolean
  /** Products Офис cannot give in full (requests of one product counted together). */
  short: ShortLine[]
  /** Nothing left to send (every number is 0). */
  nothing: boolean
  /** „Одобри“ will put the products into a trip by itself. */
  autoTrip: boolean
}

/** What „Одобри“ will do with these numbers and this free Офис stock. */
export function previewApproval(lines: ApproveLine[], freeByProduct: Record<string, number>): ApprovePreview {
  const changed = lines.some(l => l.qty !== l.requested)
  const want = new Map<string, { name: string; qty: number }>()
  for (const l of lines) {
    if (!(l.qty > 0)) continue
    const cur = want.get(l.product_id)
    want.set(l.product_id, { name: l.product_name, qty: (cur?.qty ?? 0) + l.qty })
  }
  const short: ShortLine[] = []
  for (const [product_id, w] of want) {
    const free = Math.max(0, freeByProduct[product_id] ?? 0)
    if (w.qty > free) short.push({ product_id, name: w.name, want: w.qty, free })
  }
  short.sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  const nothing = want.size === 0
  return { changed, short, nothing, autoTrip: !changed && short.length === 0 && !nothing }
}

/** One line under „Одобри“: what happens when it is pressed. */
export function previewText(p: ApprovePreview, storeName: string): string {
  if (p.nothing) return 'Всички бройки са 0: заявката ще бъде отказана.'
  if (p.autoTrip) return `Всичко е в Офис. След „Одобри“ курсът за ${storeName} се прави сам и пратката чака опаковане.`
  if (p.changed && p.short.length === 0) return 'Променихте бройки, затова курсът не се прави сам. След „Одобри“ натиснете „Добави в курс“.'
  return `Курсът не се прави сам: ${shortText(p.short)}. Намалете бройката или одобрете и изпратете по-късно.`
}

/** „Х: искате 5, в Офис 2“, for up to three products. */
export function shortText(short: Pick<ShortLine, 'name' | 'want' | 'free'>[]): string {
  const shown = short.slice(0, 3).map(s => `„${s.name}“ искате ${s.want}, в Офис ${s.free}`)
  const more = short.length > 3 ? ` и още ${short.length - 3}` : ''
  return `${shown.join('; ')}${more}`
}

export type ApproveResult = {
  accepted: number
  rejected: number
  changed: boolean
  trip_made: boolean
  reason: 'changed' | 'short' | 'nothing' | 'error' | null
  error?: string | null
  short?: ShortLine[]
  trip_id?: string | null
  trip_number?: number | null
  new_trip?: boolean
  shipment_id?: string | null
  shipment_number?: number | null
  reopened?: boolean
  units?: number
}

const pad = (n: number | null | undefined) => String(n ?? 0).padStart(6, '0')

/** The toast after „Одобри“ / „Добави в курс“. */
export function approveMessage(r: ApproveResult, storeName: string): { title: string; description?: string } {
  if (r.trip_made) {
    const where = r.new_trip ? `Нов курс К-${pad(r.trip_number)}` : `Добавено в курс К-${pad(r.trip_number)}`
    return {
      title: `${where}, пратка П-${pad(r.shipment_number)} за ${storeName}`,
      description: `${r.units ?? 0} бр. чакат опаковане в Офис.${r.rejected > 0 ? ` Отказани (0 бр.): ${r.rejected}.` : ''}`,
    }
  }
  if (r.accepted === 0 && r.rejected > 0) return { title: 'Заявката е отказана', description: 'Всички бройки бяха 0.' }
  const title = 'Заявката е одобрена'
  switch (r.reason) {
    case 'changed':
      return { title, description: 'Бройките са променени: натиснете „Добави в курс“, когато сте готови.' }
    case 'short':
      return { title, description: `Курсът не е направен: ${shortText(r.short ?? [])}.` }
    case 'error':
      return { title, description: `Курсът не е направен: ${r.error ?? 'опитайте „Добави в курс“'}.` }
    default:
      return { title }
  }
}

/** The approve route's body, checked. */
export function parseApproveBody(body: unknown):
  | { ok: true; ids: string[]; qty: Record<string, number>; mode: ApproveMode }
  | { ok: false; error: string } {
  const b = (body ?? {}) as { ids?: unknown; qty?: unknown; mode?: unknown }
  const mode = b.mode ?? 'auto'
  if (mode !== 'auto' && mode !== 'trip') return { ok: false, error: 'Непознато действие' }
  if (!Array.isArray(b.ids) || b.ids.length === 0 || b.ids.length > 200) return { ok: false, error: 'Изберете заявка' }
  const ids = [...new Set(b.ids.map(String))]
  if (ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) return { ok: false, error: 'Непозната заявка' }
  const qty: Record<string, number> = {}
  if (b.qty != null) {
    if (typeof b.qty !== 'object' || Array.isArray(b.qty)) return { ok: false, error: 'Невалидни бройки' }
    for (const [id, v] of Object.entries(b.qty as Record<string, unknown>)) {
      if (!ids.includes(id)) return { ok: false, error: 'Бройка за заявка, която не е избрана' }
      const n = Number(v)
      if (!Number.isInteger(n) || n < 0 || n > 100000) return { ok: false, error: 'Бройката трябва да е цяло число от 0 до 100000' }
      qty[id] = n
    }
  }
  return { ok: true, ids, qty, mode }
}
