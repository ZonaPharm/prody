import { fetchAll } from '@/lib/fetch-all'
import { addDays, previousRange, type Range } from './period'
import { readDeadlines } from './deadlines-db'
import { fromManual, fromTimeline, sofiaDay, USUAL_DAYS, type EffRow, type LabelEvent, type ManualRow } from './efficiency'
import type { Deadlines, TimelineRow } from './tasks-report'

/**
 * What the efficiency needs, in one read (service-role client, server only;
 * the callers check the CEO): the tasks finished since well before the period
 * (the period before it and 90 days for the usual time) plus every open one,
 * the CEO's tasks, the label submissions and the deadlines.
 */
export async function loadEfficiencyInputs(admin: any, range: Range): Promise<{
  timeline: (TimelineRow & { done_day: string | null; started_day: string | null })[]
  rows: EffRow[]
  labelEvents: LabelEvent[]
  deadlines: Deadlines
  since: string
}> {
  const prev = previousRange(range)
  const first = [prev.from, addDays(range.to, -USUAL_DAYS)].sort()[0]
  const since = `${addDays(first, -1)}T00:00:00Z`
  const [deadlines, timeline, manual, labelEvents] = await Promise.all([
    readDeadlines(admin),
    fetchAll<TimelineRow>(() => admin.rpc('task_timeline', { p_since: since }).order('kind').order('ref_id')),
    // The CEO's tasks (20261212_manual_tasks); none before that migration.
    fetchAll<ManualRow>(() => admin.from('manual_tasks')
      .select('id, title, assignee_id, created_at, due_at, status, done_at, done_by')
      .or(`status.eq.open,done_at.gte.${since}`).order('id')).catch(() => [] as ManualRow[]),
    fetchAll<LabelEvent & { id: string }>(() => admin.from('delivery_events')
      .select('id, delivery_id, created_by, created_at, qty')
      .eq('type', 'labelled').gte('created_at', since).order('id')).catch(() => [] as LabelEvent[]),
  ])
  const withDays = timeline.map(r => ({
    ...r,
    done_day: r.done_at ? sofiaDay(r.done_at) : null,
    started_day: r.started_at ? sofiaDay(r.started_at) : null,
  }))
  return { timeline: withDays, rows: [...fromTimeline(timeline), ...fromManual(manual)], labelEvents, deadlines, since }
}
