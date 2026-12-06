import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { leaveFailure, leaveGate } from '@/lib/leave/api'
import { logAction } from '@/lib/audit'

/** „Кой кого замества“: the CEO sets one person's list of substitutes, in order. */
const schema = z.object({
  user_id: z.string().uuid('Невалиден служител'),
  substitute_ids: z.array(z.string().uuid('Невалиден заместник')).max(50),
})

export async function PUT(request: Request) {
  const gate = await leaveGate()
  if (!gate.ok) return gate.response
  if (!gate.ceo) return NextResponse.json({ error: 'Само CEO решава кой кого замества' }, { status: 403 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const { data, error } = await (createAdminClient() as any).rpc('set_leave_substitutes', {
    p_user: body.data.user_id,
    p_subs: body.data.substitute_ids,
    p_ceo: gate.userId,
  })
  if (error) return leaveFailure('set_leave_substitutes', error)
  await logAction({ action: 'leave_substitutes_set', userId: gate.userId, metadata: { for_user: body.data.user_id, substitutes: body.data.substitute_ids } })
  return NextResponse.json({ success: true, count: data })
}
