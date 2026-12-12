import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate } from '@/lib/deliveries/api'
import { checkMailbox, processQueue } from '@/lib/inbox/service'

export const maxDuration = 300

/**
 * „Провери сега“: looks in the mailbox at once, then reads the new documents
 * after the answer (the screen refreshes while they are being read).
 */
export async function POST() {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const db = createAdminClient()
  const res = await checkMailbox(db, { force: true })
  after(() => processQueue(db, 240_000).catch(e => console.error('inbox: reading after check failed:', e instanceof Error ? e.message : String(e))))
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 })
  return NextResponse.json(res)
}
