import { isTaskKind, type Deadlines } from '@/lib/ceo/tasks-report'

/** The CEO's deadlines (service-role client). Throws when the table is not there. */
export async function readDeadlines(admin: any): Promise<Deadlines> {
  const { data, error } = await admin.from('task_deadlines').select('kind, hours')
  if (error) throw error
  const out: Deadlines = {}
  for (const r of (data || []) as { kind: unknown; hours: unknown }[]) if (isTaskKind(r.kind)) out[r.kind] = Number(r.hours)
  return out
}
