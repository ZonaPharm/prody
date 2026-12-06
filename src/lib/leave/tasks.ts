import type { Task } from '@/lib/deliveries/tasks'
import { addDays, daysWord, dayCount, rangeText, type LeaveRow, type Person } from './leave'

/**
 * Отпуски in „Задачи“, computed from the leave as it is (like the delivery
 * cards), so a card goes away by itself once it is decided or over:
 *  - CEO: each leave waiting for approval (one tap on the page);
 *  - substitute: „Замествате Иван в Ботев 12–14.12“ from 30 days before until it ends;
 *  - the person: their leave was approved or refused (for 3 days after).
 */

export const LEAVE_SOON_DAYS = 30
export const LEAVE_NEWS_DAYS = 3

export function leaveTasks(args: {
  me: string
  ceo: boolean
  today: string
  leaves: LeaveRow[]
  people: Person[]
  /** /leave for the admin area (admins, Офис), /my-leave for sellers. */
  href: string
}): Task[] {
  const { me, ceo, today, leaves, people, href } = args
  const byId = new Map(people.map(p => [p.id, p]))
  const name = (id: string | null) => (id && byId.get(id)?.name) || '—'
  const out: Task[] = []

  if (ceo) {
    for (const l of leaves) {
      if (l.status !== 'pending' || l.user_id === me) continue
      const startsSoon = l.start_date <= addDays(today, 2)
      out.push({
        key: `leave-ask-${l.id}`,
        tone: startsSoon ? 'late' : 'do',
        icon: 'calendar',
        label: 'Отпуска',
        title: `Чака одобрение: ${name(l.user_id)}`,
        when: `${rangeText(l.start_date, l.end_date, today)} · ${daysWord(dayCount(l.start_date, l.end_date))}${startsSoon ? ', започва скоро' : ''}`,
        detail: l.substitute_id ? `Заместник: ${name(l.substitute_id)}` : 'Без заместник — изберете кой да замести',
        href,
        cta: 'Одобри или откажи',
      })
    }
  }

  for (const l of leaves) {
    if (l.status !== 'approved' || l.substitute_id !== me) continue
    if (l.end_date < today || l.start_date > addDays(today, LEAVE_SOON_DAYS)) continue
    const store = l.store_id ? byId.get(l.user_id)?.store ?? null : null
    const now = l.start_date <= today
    out.push({
      key: `leave-cover-${l.id}`,
      tone: 'coming',
      icon: 'calendar',
      label: 'Заместване',
      title: `Замествате ${name(l.user_id)}${store ? ` в ${store}` : ''}`,
      when: `${rangeText(l.start_date, l.end_date, today)}${now ? ' · сега' : ''}`,
      detail: store ? `В тези дни касата ви се отваря направо в ${store}.` : undefined,
      href,
      cta: 'Виж отпуските',
    })
  }

  for (const l of leaves) {
    if (l.user_id !== me || !l.decided_at || l.decided_by === me) continue
    if (l.status !== 'approved' && l.status !== 'refused') continue
    const decidedDay = new Date(l.decided_at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
    if (decidedDay < addDays(today, -LEAVE_NEWS_DAYS)) continue
    const when = rangeText(l.start_date, l.end_date, today)
    out.push({
      key: `leave-news-${l.id}`,
      tone: 'coming',
      icon: 'calendar',
      label: 'Отпуска',
      title: l.status === 'approved' ? `Отпуската ви ${when} е одобрена` : `Отпуската ви ${when} е отказана`,
      detail: l.status === 'approved'
        ? (l.substitute_id ? `Замества ви ${name(l.substitute_id)}.` : undefined)
        : (l.refuse_reason ? `Причина: ${l.refuse_reason}` : undefined),
      href,
      cta: 'Виж отпуските',
    })
  }
  return out
}
