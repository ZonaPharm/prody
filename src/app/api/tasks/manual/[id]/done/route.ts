import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { hasRole } from '@/lib/roles'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { completeManual } from '@/lib/ceo/manual-tasks-db'
import { logAction } from '@/lib/audit'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const schema = z.object({ note: z.string().trim().max(2000, 'До 2000 знака').optional().nullable() })

/**
 * „Готово“ on a task the CEO gave (manual_tasks): by whoever has it; an admin
 * may mark it for them. Whoever gave it gets a notification.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('id, role, roles, is_active').eq('id', user.id).single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const { id } = await params
  if (!UUID.test(id)) return NextResponse.json({ error: 'Задачата не е намерена' }, { status: 404 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response

  try {
    const r = await completeManual(createAdminClient(), id, profile.id, hasRole(profile, 'admin'), body.data.note || null)
    if (r === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена или отменена.', closed: true }, { status: 409 })
    if (r === 'not_yours') return NextResponse.json({ error: 'Задачата е възложена на друг.' }, { status: 403 })
    await logAction({ action: 'task_done', userId: profile.id, entityType: 'manual_task', entityId: id, details: body.data.note || undefined })
    return NextResponse.json({ success: true })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: 'Ръчните задачи още не са включени.' }, { status: 503 })
    console.error('manual task done failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина. Опитайте пак.' }, { status: 500 })
  }
}
