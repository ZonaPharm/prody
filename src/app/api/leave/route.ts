import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { leaveFailure, leaveGate } from '@/lib/leave/api'
import { LEAVE_KINDS } from '@/lib/leave/leave'
import { logAction } from '@/lib/audit'

/**
 * Ask for leave (Отпуски, migration 20261214_employee_leave). The CEO may enter
 * it for someone else (user_id); request_leave checks who may and whether a
 * substitute is free.
 */
const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Изберете дата')
const schema = z.object({
  kind: z.enum(LEAVE_KINDS),
  start: YMD,
  end: YMD,
  note: z.string().max(500, 'Бележката е твърде дълга').optional().nullable(),
  user_id: z.string().uuid('Невалиден служител').optional().nullable(),
}).refine(v => v.end >= v.start, { message: 'Последният ден е преди първия', path: ['end'] })

export async function POST(request: Request) {
  const gate = await leaveGate()
  if (!gate.ok) return gate.response
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const forUser = body.data.user_id || gate.userId
  if (forUser !== gate.userId && !gate.ceo) {
    return NextResponse.json({ error: 'Само CEO въвежда отпуска за друг' }, { status: 403 })
  }
  const { data, error } = await (createAdminClient() as any).rpc('request_leave', {
    p_user: forUser,
    p_kind: body.data.kind,
    p_start: body.data.start,
    p_end: body.data.end,
    p_note: body.data.note ?? null,
    p_by: gate.userId,
  })
  if (error) return leaveFailure('request_leave', error)
  await logAction({ action: 'leave_requested', userId: gate.userId, entityType: 'leave', entityId: data ?? undefined, details: `${body.data.kind}: ${body.data.start} – ${body.data.end}`, metadata: forUser !== gate.userId ? { for_user: forUser } : undefined })
  return NextResponse.json({ success: true, id: data })
}
