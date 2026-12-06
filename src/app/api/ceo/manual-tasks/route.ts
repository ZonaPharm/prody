import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { createManual } from '@/lib/ceo/manual-tasks-db'
import { sofiaEndOfDay } from '@/lib/ceo/manual-tasks'
import { sofiaToday } from '@/lib/date-utils'
import { logAction } from '@/lib/audit'

/**
 * „Нова задача“ in the CEO's brief: work given directly, not from the
 * deliveries (migration 20261212_manual_tasks). The person gets a notification
 * and a card in „Задачи“ with „Готово“.
 */
const schema = z.object({
  title: z.string().trim().min(1, 'Напишете какво трябва да се свърши').max(200, 'До 200 знака'),
  note: z.string().trim().max(2000, 'До 2000 знака').optional().nullable(),
  assigneeId: z.string().uuid('Изберете на кого'),
  estimateHours: z.number().positive('Времето трябва да е над 0').max(2000).optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Невалиден срок').optional().nullable(),
})

export async function POST(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const b = body.data
  if (b.dueDate && b.dueDate < sofiaToday()) return NextResponse.json({ error: 'Срокът е в миналото' }, { status: 400 })

  try {
    const r = await createManual(createAdminClient(), {
      title: b.title,
      note: b.note || null,
      assigneeId: b.assigneeId,
      estimateHours: b.estimateHours ? Math.round(b.estimateHours * 10) / 10 : null,
      dueAt: b.dueDate ? sofiaEndOfDay(b.dueDate) : null,
    }, gate.userId)
    if (!r) return NextResponse.json({ error: 'Този човек не е активен' }, { status: 409 })
    await logAction({ action: 'ceo_task_created', userId: gate.userId, entityType: 'manual_task', entityId: r.id, details: `${b.title} → ${r.name}` })
    return NextResponse.json({ success: true, id: r.id, name: r.name })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: 'Ръчните задачи още не са в базата: пуснете миграцията 20261212_manual_tasks.sql' }, { status: 503 })
    console.error('manual task create failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
