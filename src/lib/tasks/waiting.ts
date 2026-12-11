import { sortTasks, type Task, type TaskTone } from '@/lib/deliveries/tasks'

/**
 * „Чака те“: what on Задачи waits for THIS person, for the strip on top of
 * every screen and the count on the bell. The count stays until the task is
 * done, not until Задачи is opened (the old count was mostly unread
 * notifications and dropped as soon as the page was seen).
 *
 * Who a card is for follows the 7:00 reminders (src/lib/ceo/reminders.ts,
 * `recipients`), so the strip and the reminder never disagree:
 * - taken („Поемам“, a CEO move, or a store task on the store's person): only that person;
 * - not taken: labelling and packing are Офис work, problems are admin work;
 *   the CEO hands those out and is not in the pool;
 * - every other card is the person's own already (their trip, their store's
 *   shipment, a task the CEO gave them, a meeting, a leave to answer).
 */

export type Viewer = {
  id: string
  /** Has Администратор (src/lib/roles.ts). */
  admin: boolean
  /** Has Офис. */
  office: boolean
  ceo: boolean
}

/**
 * The Офис/admin pipeline cards that are not on anyone's name: everyone in the
 * admin area sees them on Задачи, but for the CEO they are the team's work
 * (the expiry dates in Офис too: the CEO has the box on „Развитие“).
 */
const TEAM_KEYS = /^(problems$|receive$|trip$|plan-|send-|order-|collect-|expiry-|price-office-)/

export function isMine(t: Task, v: Viewer): boolean {
  if (t.tone === 'coming') return false
  if (t.claim) {
    if (t.claim.by) return t.claim.by === v.id
    if (v.ceo) return false
    if (t.claim.kind === 'problem') return v.admin
    if (t.claim.kind === 'label' || t.claim.kind === 'pack') return v.office
    return true
  }
  if (v.ceo && TEAM_KEYS.test(t.key)) return false
  return true
}

export type WaitingTop = {
  key: string
  tone: Exclude<TaskTone, 'coming'>
  label: string
  title: string
  href: string | null
  cta: string | null
  /** „След срока с 5 ч.“ / „днес, 9:00: закъснява“. */
  when: string | null
}

export type Waiting = {
  /** Cards waiting for this person: the number on the bell. */
  count: number
  /** The most urgent one, shown on the strip. */
  top: WaitingTop | null
  /** Notifications not seen yet (Задачи → Известия). */
  unread: number
}

export function waitingFor(tasks: Task[], unread: number, v: Viewer): Waiting {
  const mine = sortTasks(tasks.filter(t => isMine(t, v)))
  const t = mine[0]
  return {
    count: mine.length,
    unread: Math.max(0, unread),
    top: t
      ? {
          key: t.key,
          tone: t.tone as WaitingTop['tone'],
          label: t.label,
          title: t.title,
          href: t.href ?? null,
          cta: t.cta ?? null,
          when: t.overdue ?? t.when ?? null,
        }
      : null,
  }
}

export const NO_WAITING: Waiting = { count: 0, top: null, unread: 0 }

/**
 * On a phone the button keeps its first word when that is the action
 * („Приеми пратката“ → „Приеми“, „Опаковай“), otherwise „Отвори“.
 */
const NOT_A_VERB = new Set(['Към', 'За', 'Нов', 'Одобри'])
export function shortCta(cta: string | null) {
  const first = cta?.trim().split(/\s+/)[0]
  if (!first || NOT_A_VERB.has(first) || first.length > 12) return 'Отвори'
  return first
}
