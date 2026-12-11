/**
 * Ръчни задачи (Владимир, 2026-12-05): work the CEO gives directly, which does
 * not come from the deliveries („по друг повод, който не можем да изчислим“):
 * what, to whom, an estimate of the time it takes, and by when. The person sees
 * it in „Задачи“ and presses „Готово“; it counts in the workload and is
 * reminded at 7:00 once past its deadline. Pure; manual-tasks-db.ts reads/writes.
 * Migration 20261212_manual_tasks.sql.
 */

import type { Task } from '@/lib/deliveries/tasks'

export type ManualTask = {
  id: string
  title: string
  note: string | null
  assignee_id: string
  created_by: string | null
  created_at: string
  estimate_hours: number | string | null
  due_at: string | null
  status: 'open' | 'done' | 'cancelled'
  done_at: string | null
  done_by: string | null
  done_note: string | null
}

/** Work hours as given: „1,5 ч.“, „16 ч.“ (not turned into days: it is work time, not waiting). */
export const hoursText = (h: number) => `${(Math.round(h * 10) / 10).toLocaleString('bg-BG')} ч.`

export const isOverdue = (t: Pick<ManualTask, 'status' | 'due_at'>, now: number) =>
  t.status === 'open' && !!t.due_at && new Date(t.due_at).getTime() < now

export const estimateOf = (t: Pick<ManualTask, 'estimate_hours'>) => {
  const n = Number(t.estimate_hours)
  return t.estimate_hours != null && Number.isFinite(n) && n > 0 ? n : null
}

const sofiaDay = (at: string | number) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })

/** „днес“, „утре“, „вчера“, else „6.12“. */
export function dueText(dueAt: string, now: number): string {
  const day = sofiaDay(dueAt)
  const today = sofiaDay(now)
  const d = (n: number) => sofiaDay(now + n * 86400000)
  if (day === today) return 'днес'
  if (day === d(1)) return 'утре'
  if (day === d(-1)) return 'вчера'
  return `${Number(day.slice(8, 10))}.${day.slice(5, 7)}`
}

/**
 * End of a Sofia calendar day (23:59 local) as an instant, for a deadline
 * chosen as a date. Works in summer and winter time.
 */
export function sofiaEndOfDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const noon = new Date(Date.UTC(y, m - 1, d, 12))
  const local = Number(noon.toLocaleString('en-GB', { timeZone: 'Europe/Sofia', hour: '2-digit', hour12: false }))
  const offset = local - 12
  return new Date(Date.UTC(y, m - 1, d, 23 - offset, 59)).toISOString()
}

/** The card in „Задачи“ of the person it was given to. */
export function manualCard(t: ManualTask, byName: string | null, now: number): Task {
  const late = isOverdue(t, now)
  const est = estimateOf(t)
  return {
    key: `manual-${t.id}`,
    tone: late ? 'late' : 'do',
    icon: 'user',
    label: byName ? `Задача от ${byName}` : 'Задача',
    title: t.title,
    when: t.due_at ? `${late ? 'Срокът беше' : 'До'} ${dueText(t.due_at, now)}` : undefined,
    detail: [t.note, est ? `Около ${hoursText(est)}` : null].filter(Boolean).join(' · ') || undefined,
    manual: { id: t.id, from: byName },
  }
}

export function manualLateText(t: ManualTask, now: number) {
  return {
    kind: 'task_late' as const,
    title: `Закъснява: ${t.title}`.slice(0, 300),
    body: `${t.due_at ? `Срокът беше ${dueText(t.due_at, now)}. ` : ''}Моля, свършете я и натиснете „Готово“ в „Задачи“.`,
  }
}

export function manualAssignedText(t: Pick<ManualTask, 'title' | 'due_at' | 'estimate_hours'>, by: string | null, now: number) {
  const est = estimateOf(t)
  return {
    kind: 'task_assigned' as const,
    title: `Нова задача: ${t.title}`.slice(0, 300),
    body: [by ? `От ${by}.` : null, t.due_at ? `Срок: ${dueText(t.due_at, now)}.` : null, est ? `Около ${hoursText(est)}` : null]
      .filter(Boolean).join(' ') || 'Вижте я в „Задачи“.',
  }
}

export function manualDoneText(t: Pick<ManualTask, 'title'>, by: string | null, note: string | null) {
  return {
    kind: 'task_done' as const,
    title: `Готово: ${t.title}`.slice(0, 300),
    body: [by ? `${by} я отбеляза като свършена.` : 'Отбелязана като свършена.', note ? `Бележка: ${note}` : null].filter(Boolean).join(' ').slice(0, 2000),
  }
}
