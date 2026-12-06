import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody, rpcFailure } from '@/lib/deliveries/api'
import { deliveriesActive } from '@/lib/deliveries/feature'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { logAction } from '@/lib/audit'

/**
 * „Поемам“ / „Пусни“ on a card in Задачи (migration 20261209_task_claims).
 * Any active account may call it; claim_task lets through only who may do that
 * kind of task (Офис/admin, the shipment's store, admins for problems).
 */
const schema = z.object({
  kind: z.enum(['label', 'pack', 'store', 'problem']),
  ref: z.string().uuid('Невалидна задача'),
  take: z.boolean(),
})

export async function POST(request: Request) {
  if (!deliveriesActive()) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any)
    .select('id, is_active')
    .eq('id', user.id)
    .single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await parseBody(request, schema)
  if (!body.ok) return body.response

  const { data, error } = await (createAdminClient() as any).rpc('claim_task', {
    p_kind: body.data.kind,
    p_ref: body.data.ref,
    p_user: profile.id,
    p_take: body.data.take,
  })
  if (error) {
    if (isMissingDbObject(error)) return NextResponse.json({ error: '„Поемам“ още не е включено.' }, { status: 503 })
    if (error.code === '42501') return NextResponse.json({ error: error.message }, { status: 403 })
    return rpcFailure('claim_task', error, 'Не мина')
  }
  if (data === 'closed') return NextResponse.json({ error: 'Задачата вече е свършена.', closed: true }, { status: 409 })
  if (data === 'not_yours') return NextResponse.json({ error: 'Задачата е поета от друг.' }, { status: 409 })
  await logAction({ action: body.data.take ? 'task_claimed' : 'task_unclaimed', userId: profile.id, entityType: body.data.kind, entityId: body.data.ref })
  return NextResponse.json({ success: true })
}
