import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, parseBody } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'
import { fetchFromSender, loadSettings, processQueue } from '@/lib/inbox/service'

export const maxDuration = 300

const addSchema = z.object({
  email: z.string().trim().toLowerCase().email('Невалиден имейл').max(200),
  supplier_id: z.guid().nullable().optional(),
})

/**
 * Known senders: only their messages are taken from the mailbox. Adding one
 * also takes their messages of the last 14 days (they were skipped before).
 */
export async function POST(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const body = await parseBody(request, addSchema)
  if (!body.ok) return body.response
  const db = createAdminClient()
  const { email, supplier_id } = body.data
  const { error } = await (db.from('inbox_senders') as any)
    .upsert({ email, supplier_id: supplier_id ?? null, added_by: gate.user.id }, { onConflict: 'email' })
  if (error) {
    console.error('inbox sender save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Подателят не можа да се запише' }, { status: 500 })
  }
  // No longer "skipped".
  const s = await loadSettings(db)
  if (s?.skipped_senders?.some(x => x.email === email)) {
    await (db.from('inbox_settings') as any).update({ skipped_senders: s.skipped_senders.filter(x => x.email !== email) }).eq('id', 1)
  }
  await logAction({ action: 'inbox_sender_added', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_sender', details: email })
  after(async () => {
    try {
      if (s?.enabled) await fetchFromSender(db, email, supplier_id ?? null)
      await processQueue(db, 200_000)
    } catch (e) {
      console.error('inbox: fetching a new sender failed:', e instanceof Error ? e.message : String(e))
    }
  })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const email = new URL(request.url).searchParams.get('email')?.trim().toLowerCase()
  if (!email) return NextResponse.json({ error: 'Няма имейл' }, { status: 400 })
  const db = createAdminClient()
  await (db.from('inbox_senders') as any).delete().eq('email', email)
  await logAction({ action: 'inbox_sender_removed', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_sender', details: email })
  return NextResponse.json({ ok: true })
}
