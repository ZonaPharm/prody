import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { runTaskReminders } from '@/lib/ceo/reminders-db'
import { logAction } from '@/lib/audit'

/**
 * „Напомни“ in the CEO's morning brief: one open task, now. Whoever has it gets
 * a notification in „Задачи“, else its team (Офис, the store, the admins).
 */
const schema = z.object({
  kind: z.enum(['label', 'pack', 'send', 'store', 'problem', 'manual']),
  ref: z.string().uuid('Невалидна задача'),
})

export async function POST(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response

  try {
    const r = await runTaskReminders(createAdminClient(), { only: body.data, by: gate.userId })
    if (r.tasks === 0) return NextResponse.json({ error: 'Задачата вече е свършена.', closed: true }, { status: 409 })
    if (r.notified === 0) return NextResponse.json({ error: 'Няма на кого да се напомни: никой не може да я свърши.' }, { status: 409 })
    await logAction({ action: 'ceo_reminded', userId: gate.userId, entityType: body.data.kind, entityId: body.data.ref, details: (r.names || []).join(', ') })
    return NextResponse.json({ success: true, names: r.names })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: 'Напомнянията още не са в базата: пуснете миграцията 20261211_task_reminders.sql' }, { status: 503 })
    console.error('ceo remind failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
