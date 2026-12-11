import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate } from '@/lib/deliveries/api'
import { loadSettings } from '@/lib/inbox/service'
import { inboxReady } from '@/lib/inbox/settings'
import { imapErrorText, testMailbox } from '@/lib/inbox/imap'

export const maxDuration = 60

/** „Провери връзката“ with the saved settings: opens the folder, reads nothing. */
export async function POST() {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const s = await loadSettings(createAdminClient())
  if (!inboxReady(s)) return NextResponse.json({ error: 'Първо въведете сървър, потребител и парола и натиснете „Запази“.' }, { status: 400 })
  try {
    const r = await testMailbox({ imap_host: s.imap_host, imap_port: s.imap_port, imap_secure: s.imap_secure, imap_user: s.imap_user, imap_pass: s.imap_pass, folder: s.folder })
    return NextResponse.json({ ok: true, messages: r.messages, folders: r.folders })
  } catch (e) {
    return NextResponse.json({ error: imapErrorText(e) }, { status: 400 })
  }
}
