import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { assignTask, releaseTask } from '@/lib/ceo/reminders-db'
import { logAction } from '@/lib/audit'

/**
 * „Възложи“ in the CEO's morning brief: the task goes on this person's name
 * (like „Поемам“, migration 20261209_task_claims) and they get a notification.
 * The database lets it through only to someone who may do that kind of task.
 * `userId: null` (moved to „Никой“ on the board) frees it again.
 */
const schema = z.object({
  kind: z.enum(['label', 'pack', 'store', 'problem']),
  ref: z.string().uuid('Невалидна задача'),
  userId: z.string().uuid('Изберете човек').nullable(),
})

export async function POST(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response

  try {
    const { kind, ref, userId } = body.data
    if (userId === null) {
      const r = await releaseTask(createAdminClient(), { kind, ref })
      if (r === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена.', closed: true }, { status: 409 })
      await logAction({ action: 'ceo_task_released', userId: gate.userId, entityType: kind, entityId: ref })
      return NextResponse.json({ success: true, name: null })
    }
    const r = await assignTask(createAdminClient(), { kind, ref, userId, by: gate.userId })
    if (r.result === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена.', closed: true }, { status: 409 })
    await logAction({ action: 'ceo_task_assigned', userId: gate.userId, entityType: kind, entityId: ref, details: r.name ?? undefined, metadata: { to: userId } })
    return NextResponse.json({ success: true, name: r.name })
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code
    if (code === '42501') return NextResponse.json({ error: (e as any).message }, { status: 403 })
    if (isMissingDbObject(e)) return NextResponse.json({ error: '„Възложи“ още не е включено: пуснете миграциите.' }, { status: 503 })
    console.error('ceo assign failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
