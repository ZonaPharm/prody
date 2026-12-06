import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { reassignManual } from '@/lib/ceo/manual-tasks-db'
import { logAction } from '@/lib/audit'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const schema = z.object({ userId: z.string().uuid('Изберете човек') })

/** A task the CEO gave, moved to another person on the board. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Задачата не е намерена' }, { status: 404 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  try {
    const r = await reassignManual(createAdminClient(), id, body.data.userId, gate.userId)
    if (r === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена или отменена.', closed: true }, { status: 409 })
    if (r === 'no_person') return NextResponse.json({ error: 'Този човек не е активен' }, { status: 409 })
    await logAction({ action: 'ceo_task_reassigned', userId: gate.userId, entityType: 'manual_task', entityId: id, metadata: { to: body.data.userId } })
    return NextResponse.json({ success: true })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: 'Ръчните задачи още не са в базата: пуснете миграцията 20261212_manual_tasks.sql' }, { status: 503 })
    console.error('manual task reassign failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
