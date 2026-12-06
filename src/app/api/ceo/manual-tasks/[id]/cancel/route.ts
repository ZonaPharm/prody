import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { ceoGate } from '@/lib/ceo/gate'
import { cancelManual } from '@/lib/ceo/manual-tasks-db'
import { logAction } from '@/lib/audit'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** „Отмени“ on a task the CEO gave: it leaves the person's „Задачи“. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Задачата не е намерена' }, { status: 404 })
  try {
    const r = await cancelManual(createAdminClient(), id, gate.userId)
    if (r === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена или отменена.', closed: true }, { status: 409 })
    await logAction({ action: 'ceo_task_cancelled', userId: gate.userId, entityType: 'manual_task', entityId: id })
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error('manual task cancel failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
