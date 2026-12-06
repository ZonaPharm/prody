/**
 * Натоварване на служителите (Владимир, 2026-12-05, „Свършено + чакащо сега“):
 * per person, what they did in the period and what is on their name now,
 * against the colleagues of the same group — real counts, no made-up weights.
 *
 * The share: for each kind of work the group did, the person's part of it;
 * then the average of those parts, each kind counting as much as the share of
 * the group that does it (selling, done by every seller, counts fully; taking
 * in a shipment, done by one of five, counts a fifth). A group of three where
 * everybody does an equal part gives each 33 %; ratio = share ÷ (1 / people).
 */

import { hasRole } from '@/lib/roles'

export type WorkKind = 'sold' | 'received' | 'labels' | 'packed' | 'sent' | 'accepted' | 'problems' | 'manual'
export const WORK_KINDS: WorkKind[] = ['sold', 'received', 'labels', 'packed', 'sent', 'accepted', 'problems', 'manual']

const WORDS: Record<WorkKind, [string, string]> = {
  sold: ['продадена бройка', 'продадени бройки'],
  received: ['приета доставка', 'приети доставки'],
  labels: ['етикет', 'етикета'],
  packed: ['опакована пратка', 'опаковани пратки'],
  sent: ['изпратена пратка', 'изпратени пратки'],
  accepted: ['приета пратка', 'приети пратки'],
  problems: ['решен проблем', 'решени проблема'],
  manual: ['възложена задача', 'възложени задачи'],
}
export const workWord = (k: WorkKind, n: number) => `${n.toLocaleString('bg-BG')} ${n === 1 ? WORDS[k][0] : WORDS[k][1]}`

export type WorkGroup = 'office' | 'stores' | 'admins'
export const GROUP_LABEL: Record<WorkGroup, string> = { office: 'Офис', stores: 'Магазини', admins: 'Администратори' }

export type WorkPerson = { id: string; roles?: string[] | null; role?: string | null; store_id?: string | null; active: boolean }

/** Офис first (who has the role), then the store people, then the other admins. */
export function groupOf(p: WorkPerson, warehouseIds: Set<string>): WorkGroup {
  if (hasRole(p, 'office')) return 'office'
  if (p.store_id && !warehouseIds.has(p.store_id) && !hasRole(p, 'admin')) return 'stores'
  if (hasRole(p, 'admin')) return 'admins'
  return p.store_id && warehouseIds.has(p.store_id) ? 'office' : 'stores'
}

export type Level = 'high' | 'normal' | 'low'

export type PersonLoad = {
  id: string
  group: WorkGroup
  done: Partial<Record<WorkKind, number>>
  /** Days with at least one sale in the period. */
  saleDays: number
  /** On their name now, and of those past the deadline. */
  openNow: number
  lateNow: number
  /** Average part of the group's work, 0..1; null when the group did nothing. */
  share: number | null
  /** 1 / people in the group who did something or have something on their name. */
  fair: number
  level: Level
  /** Too much on their name right now. */
  overloadedNow: boolean
  /** Tasks the CEO gave (not counted from the work): estimated hours done in the period, and still open. */
  manualHours: number
  openHours: number
}

export type LoadInput = {
  people: WorkPerson[]
  warehouseIds: Set<string>
  /** Per person: counts in the period. */
  done: Record<string, Partial<Record<WorkKind, number>>>
  saleDays: Record<string, number>
  openNow: Record<string, number>
  lateNow: Record<string, number>
  /** Estimated hours of the manual tasks: done in the period, open now. */
  manualHours?: Record<string, number>
  openHours?: Record<string, number>
}

/** On one's name now: from this many, or with anything past the deadline and 3+. */
export const OVERLOAD_OPEN = 5

export function buildWorkload(input: LoadInput): PersonLoad[] {
  const active = (id: string) => {
    const d = input.done[id] || {}
    return WORK_KINDS.some(k => (d[k] || 0) > 0) || (input.openNow[id] || 0) > 0
  }
  const people = input.people.filter(p => active(p.id))
  const groups = new Map<WorkGroup, WorkPerson[]>()
  for (const p of people) {
    const g = groupOf(p, input.warehouseIds)
    groups.set(g, [...(groups.get(g) || []), p])
  }

  const out: PersonLoad[] = []
  for (const [group, members] of groups) {
    const totals: Partial<Record<WorkKind, number>> = {}
    for (const m of members) for (const k of WORK_KINDS) totals[k] = (totals[k] || 0) + (input.done[m.id]?.[k] || 0)
    const kinds = WORK_KINDS.filter(k => (totals[k] || 0) > 0)
    const weight = Object.fromEntries(kinds.map(k => [k, members.filter(m => (input.done[m.id]?.[k] || 0) > 0).length / members.length]))
    const weights = kinds.reduce((s, k) => s + weight[k], 0)
    const fair = 1 / members.length
    for (const m of members) {
      const d = input.done[m.id] || {}
      const share = kinds.length ? kinds.reduce((s, k) => s + weight[k] * (d[k] || 0) / totals[k]!, 0) / weights : null
      const ratio = share == null ? 1 : share / fair
      const openNow = input.openNow[m.id] || 0
      const lateNow = input.lateNow[m.id] || 0
      out.push({
        id: m.id,
        group,
        done: d,
        saleDays: input.saleDays[m.id] || 0,
        openNow,
        lateNow,
        share: share == null ? null : Math.round(share * 1000) / 1000,
        fair: Math.round(fair * 1000) / 1000,
        level: members.length < 2 ? 'normal' : ratio >= 1.5 ? 'high' : ratio <= 0.5 ? 'low' : 'normal',
        overloadedNow: openNow >= OVERLOAD_OPEN || (lateNow > 0 && openNow >= 3),
        manualHours: Math.round((input.manualHours?.[m.id] || 0) * 10) / 10,
        openHours: Math.round((input.openHours?.[m.id] || 0) * 10) / 10,
      })
    }
  }
  const order: WorkGroup[] = ['office', 'stores', 'admins']
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)
    || Number(b.overloadedNow) - Number(a.overloadedNow)
    || (b.share ?? 0) - (a.share ?? 0)
    || b.openNow - a.openNow)
}

/** „2 приети доставки, 340 етикета“ — the kinds they did, in a fixed order. */
export function doneText(d: Partial<Record<WorkKind, number>>): string {
  return WORK_KINDS.filter(k => (d[k] || 0) > 0).map(k => workWord(k, d[k]!)).join(', ')
}
