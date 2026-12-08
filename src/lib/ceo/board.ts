/**
 * „Табло по хора“, the pure part: every open task as a card in the column of
 * whoever has it („Никой“ when nobody), and where it may be moved. The roles
 * are kept: a task from the work may go only to the people `candidates` lists
 * (mayTake, the same rule claim_task checks in the database); a task the CEO
 * gave may go to anyone; sending stays with the trip's driver. A store
 * acceptance nobody took sits with whoever works in that store (store-owner.ts):
 * it can be given to someone else, but not let go to „Никой“.
 */

import type { BriefData } from './brief-data'
import type { TaskKind } from './tasks-report'

export const NOBODY = 'nobody'

/** The store rule, in words, under the card. */
export const AUTO_WHY: Record<NonNullable<BriefData['board'][number]['auto']>, string> = {
  today: 'Сама при него: работи днес в магазина.',
  only: 'Сама при него: единственият продавач на магазина.',
  last: 'Сама при него: последно е работил в магазина.',
}

export type BoardCard = {
  key: string
  /** A person's id, or NOBODY. */
  owner: string
  title: string
  kind?: TaskKind
  ref?: string
  manualId?: string
  late: boolean
  /** Hours past the deadline (tasks from the work). */
  over: number | null
  dueAt?: string | null
  estimate?: number | null
  href?: string
  /** Why it does not move from here. */
  fixed?: string
  /** Why it is with this person though nobody gave it (the store rule). */
  why?: string
  may: (to: string) => boolean
}

export function boardCards(data: Pick<BriefData, 'board' | 'manual' | 'people'>): BoardCard[] {
  const anyone = new Set(data.people.map(p => p.id))
  const cards: BoardCard[] = []
  for (const t of data.board) {
    const allowed = new Set(t.candidates.map(c => c.id))
    const send = t.kind === 'send'
    cards.push({
      key: t.key,
      owner: t.ownerId ?? NOBODY,
      title: t.title,
      kind: t.kind,
      ref: t.ref,
      late: t.over != null,
      over: t.over,
      href: t.href,
      fixed: send ? (t.ownerId ? 'Шофьорът се сменя в курса.' : 'Изберете шофьор в курса.') : undefined,
      why: t.auto ? AUTO_WHY[t.auto] : undefined,
      may: to => !send && to !== (t.ownerId ?? NOBODY) && (to === NOBODY ? t.ownerId != null && !t.auto : allowed.has(to)),
    })
  }
  for (const m of data.manual) {
    cards.push({
      key: `manual:${m.id}`,
      owner: m.assigneeId,
      title: m.title,
      manualId: m.id,
      late: m.overdue,
      over: null,
      dueAt: m.dueAt,
      estimate: m.estimate,
      may: to => to !== NOBODY && to !== m.assigneeId && anyone.has(to),
    })
  }
  return cards.sort((a, b) => Number(b.late) - Number(a.late) || (b.over ?? 0) - (a.over ?? 0))
}
