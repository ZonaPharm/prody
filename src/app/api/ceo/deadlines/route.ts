import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { isTaskKind, parseDeadline } from '@/lib/ceo/tasks-report'
import { readDeadlines } from '@/lib/ceo/deadlines-db'
import { logAction } from '@/lib/audit'

export const dynamic = 'force-dynamic'

const MISSING = 'Сроковете още не са в базата: пуснете миграцията 20261207_ceo_task_deadlines.sql'

/** GET /api/ceo/deadlines — CEO only: { deadlines: { kind: hours } }. */
export async function GET() {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  try {
    return NextResponse.json({ deadlines: await readDeadlines(createAdminClient()) })
  } catch (e) {
    return NextResponse.json({ error: isMissingDbObject(e) ? MISSING : (e as any)?.message }, { status: 500 })
  }
}

/**
 * PUT /api/ceo/deadlines { deadlines: { kind: hours | null } } — CEO only.
 * null (or an empty field) takes the deadline away. Kinds left out stay.
 */
export async function PUT(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await request.json().catch(() => null)
  const input = body?.deadlines
  if (!input || typeof input !== 'object') return NextResponse.json({ error: 'Липсват сроковете' }, { status: 400 })

  const set: { kind: string; hours: number }[] = []
  const clear: string[] = []
  for (const [kind, raw] of Object.entries(input)) {
    if (!isTaskKind(kind)) return NextResponse.json({ error: `Непознат вид: ${kind}` }, { status: 400 })
    const h = parseDeadline(raw)
    if (h === undefined) return NextResponse.json({ error: 'Срокът е в часове: число над 0 и до 2000' }, { status: 400 })
    if (h === null) clear.push(kind)
    else set.push({ kind, hours: h })
  }

  const admin = createAdminClient() as any
  const now = new Date().toISOString()
  if (set.length) {
    const { error } = await admin.from('task_deadlines')
      .upsert(set.map(s => ({ ...s, updated_by: gate.userId, updated_at: now })), { onConflict: 'kind' })
    if (error) return NextResponse.json({ error: isMissingDbObject(error) ? MISSING : error.message }, { status: 500 })
  }
  if (clear.length) {
    const { error } = await admin.from('task_deadlines').delete().in('kind', clear)
    if (error) return NextResponse.json({ error: isMissingDbObject(error) ? MISSING : error.message }, { status: 500 })
  }
  await logAction({ action: 'ceo_deadlines_set', userId: gate.userId, metadata: { set, clear } })
  try {
    return NextResponse.json({ deadlines: await readDeadlines(admin) })
  } catch {
    return NextResponse.json({ deadlines: Object.fromEntries(set.map(s => [s.kind, s.hours])) })
  }
}

