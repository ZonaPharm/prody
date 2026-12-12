import { NextResponse, after } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, parseBody } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'
import { inboxSettingsSchema, inboxSettingsUpdate, publicInboxSettings } from '@/lib/inbox/settings'
import { loadSettings, reevaluateOpen } from '@/lib/inbox/service'
import { ownCompanies, ownSuggestions } from '@/lib/inbox/direction'

/**
 * Настройки → Входящ мейл. Admins only; the mailbox password is written here and
 * never read back (publicInboxSettings leaves it out).
 */
export const maxDuration = 120

export async function GET() {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const db = createAdminClient()
  const [row, senders, suppliers, read] = await Promise.all([
    loadSettings(db),
    (db.from('inbox_senders') as any).select('email, supplier_id, created_at').order('email'),
    (db.from('suppliers') as any).select('id, name, is_active').order('name'),
    // The parties on the last read documents, for „Нашите фирми“ suggestions.
    (db.from('inbox_documents') as any).select('supplier:result->doc->supplier, buyer:result->doc->buyer')
      .not('result', 'is', null).order('created_at', { ascending: false }).limit(200),
  ])
  return NextResponse.json({
    settings: publicInboxSettings(row),
    senders: senders.data ?? [],
    suppliers: suppliers.data ?? [],
    own_suggestions: ownSuggestions(read.data ?? [], ownCompanies(row?.own_companies)),
  })
}

export async function POST(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const body = await parseBody(request, inboxSettingsSchema)
  if (!body.ok) return body.response
  const db = createAdminClient()
  const previous = await loadSettings(db)
  const { data, error } = await (db.from('inbox_settings') as any)
    .upsert({ id: 1, ...inboxSettingsUpdate(body.data, previous), updated_at: new Date().toISOString(), updated_by: gate.user.id })
    .select('*').single()
  if (error) {
    console.error('inbox settings save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Настройките не можаха да се запазят' }, { status: 500 })
  }
  await logAction({
    action: 'inbox_settings_update', userId: gate.user.id, userName: gate.user.display_name, entityType: 'inbox_settings',
    details: `${body.data.enabled ? 'включен' : 'изключен'}, ${body.data.imap_user || 'без потребител'}${body.data.imap_pass ? ', нова парола' : ''}`,
  })
  // Other companies of ours: the open documents may change direction.
  const before = JSON.stringify(ownCompanies(previous?.own_companies))
  if (JSON.stringify(ownCompanies(data?.own_companies)) !== before) after(() => reevaluateOpen(createAdminClient()).then(() => undefined))
  return NextResponse.json({ settings: publicInboxSettings(data) })
}
