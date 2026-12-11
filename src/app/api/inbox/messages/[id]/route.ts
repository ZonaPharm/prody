import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid, parseBody } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'

const schema = z.object({ action: z.enum(['ignore', 'restore']) })

/** „Скрий“ an incoming message (not a document), or bring it back. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const db = createAdminClient()
  const ignore = body.data.action === 'ignore'
  const { data } = await (db.from('inbox_messages') as any)
    .update(ignore ? { status: 'ignored', handled_by: gate.user.id, handled_at: new Date().toISOString() } : { status: 'new', handled_by: null, handled_at: null })
    .eq('id', id).select('id, subject')
  if (!data?.length) return NextResponse.json({ error: 'Писмото не е намерено' }, { status: 404 })
  if (ignore) await logAction({ action: 'inbox_message_ignored', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_message', entityId: id, details: data[0].subject ?? '' })
  return NextResponse.json({ ok: true })
}
