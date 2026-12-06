import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid, parseBody } from '@/lib/deliveries/api'
import { leaveFailure, leaveGate } from '@/lib/leave/api'
import { logAction } from '@/lib/audit'

/**
 * One leave: the CEO approves (with who stands in) or refuses; the person
 * cancels their own, the CEO any. The database functions check who may.
 */
const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), substitute_id: z.string().uuid('Невалиден заместник').nullable() }),
  z.object({ action: z.literal('refuse'), reason: z.string().max(300, 'Причината е твърде дълга').optional().nullable() }),
  z.object({ action: z.literal('cancel') }),
])

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const gate = await leaveGate()
  if (!gate.ok) return gate.response
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const admin = createAdminClient() as any
  const b = body.data

  if (b.action === 'cancel') {
    const { data, error } = await admin.rpc('cancel_leave', { p_id: id, p_by: gate.userId })
    if (error) return leaveFailure('cancel_leave', error)
    if (data === 'not_yours') return NextResponse.json({ error: 'Това не е ваша отпуска.' }, { status: 403 })
    if (data === 'closed') return NextResponse.json({ error: 'Отпуската вече е отменена или минала.', closed: true }, { status: 409 })
    await logAction({ action: 'leave_cancelled', userId: gate.userId, entityType: 'leave', entityId: id })
    return NextResponse.json({ success: true })
  }

  if (!gate.ceo) return NextResponse.json({ error: 'Само CEO одобрява отпуски' }, { status: 403 })
  const { data, error } = await admin.rpc('decide_leave', {
    p_id: id,
    p_ceo: gate.userId,
    p_approve: b.action === 'approve',
    p_substitute: b.action === 'approve' ? b.substitute_id : null,
    p_reason: b.action === 'refuse' ? b.reason ?? null : null,
  })
  if (error) return leaveFailure('decide_leave', error)
  if (data === 'closed') return NextResponse.json({ error: 'Молбата вече е решена или отменена.', closed: true }, { status: 409 })
  await logAction({ action: b.action === 'approve' ? 'leave_approved' : 'leave_refused', userId: gate.userId, entityType: 'leave', entityId: id })
  return NextResponse.json({ success: true })
}
