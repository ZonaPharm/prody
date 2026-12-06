import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { leaveFailure, leaveGate } from '@/lib/leave/api'
import { logAction } from '@/lib/audit'

/** The CEO enters one person's agreed paid leave days for a year (null clears it). */
const schema = z.object({
  user_id: z.string().uuid('Невалиден служител'),
  year: z.number().int().min(2020).max(2100),
  days: z.number().int('Цяло число дни').min(0, 'Дните не може да са под 0').max(366, 'Твърде много дни').nullable(),
})

export async function PUT(request: Request) {
  const gate = await leaveGate()
  if (!gate.ok) return gate.response
  if (!gate.ceo) return NextResponse.json({ error: 'Само CEO въвежда полагаемите дни' }, { status: 403 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const { error } = await (createAdminClient() as any).rpc('set_leave_allowance', {
    p_user: body.data.user_id,
    p_year: body.data.year,
    p_days: body.data.days,
    p_ceo: gate.userId,
  })
  if (error) return leaveFailure('set_leave_allowance', error)
  await logAction({ action: 'leave_allowance_set', userId: gate.userId, details: `${body.data.year}: ${body.data.days} дни`, metadata: { for_user: body.data.user_id } })
  return NextResponse.json({ success: true })
}
