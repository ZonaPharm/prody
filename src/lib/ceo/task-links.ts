import { formatDeliveryNumber, formatShipmentNumber } from '@/lib/deliveries/format'
import { TASK_LABEL, type TaskKind } from './tasks-report'
import { formatDuration, type EffKind, type Limit } from './efficiency'
import type { Range } from './period'

/** Names of the kinds of work, also for the CEO's own tasks. */
export const EFF_LABEL: Record<EffKind, string> = { ...TASK_LABEL, manual: 'Задачи от „Нова задача“' }

type TaskRef = { kind: EffKind | TaskKind; link_id: string | null; ref_number: number | null; title?: string | null }

/** Where a task opens: the delivery, the trip, the problems or the CEO page. */
export function taskHref(t: TaskRef): string | undefined {
  if (t.kind === 'manual') return undefined
  if (t.kind === 'problem') return '/deliveries/problems'
  if (!t.link_id) return undefined
  return t.kind === 'label' ? `/deliveries/${t.link_id}` : `/deliveries/trips/${t.link_id}`
}

export function taskTitle(t: TaskRef): string {
  if (t.kind === 'manual') return t.title || 'Задача'
  const label = TASK_LABEL[t.kind]
  if (t.kind === 'label' || t.kind === 'problem') return t.ref_number ? `${label} · ${formatDeliveryNumber(t.ref_number)}` : label
  return `${label} · ${formatShipmentNumber(t.ref_number)}`
}

export const EFF_SHORT: Record<EffKind, string> = {
  label: 'етикети', pack: 'опаковане', send: 'изпращане', store: 'приемане', problem: 'проблеми', manual: 'възложени',
}

export const TONE_TEXT = { good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-red-700' } as const

/** The details page of one step (?kind=) or one person (?person=), for the period. */
export const drillHref = (q: Record<string, string>, range: Range) =>
  `/ceo/efficiency?${new URLSearchParams({ ...q, from: range.from, to: range.to })}`

export function limitText(l: Limit): string {
  if (!l) return 'без срок'
  if ('at' in l) return 'до датата си'
  return l.source === 'ceo' ? `срок ${formatDuration(l.hours)}` : `обичайно до ${formatDuration(l.hours)}`
}
