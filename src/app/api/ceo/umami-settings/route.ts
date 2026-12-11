import { NextResponse } from 'next/server'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { readPublicUmamiSettings, saveUmamiSettings, umamiSettingsSchema } from '@/lib/site-traffic/settings-db'

export const dynamic = 'force-dynamic'

const MIGRATION = 'Настройките още не са в базата: пуснете миграцията 20270105_umami.sql'

/** GET /api/ceo/umami-settings — CEO only. Never the password or the API key, only whether one is saved. */
export async function GET() {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  try {
    return NextResponse.json(await readPublicUmamiSettings(createAdminClient()))
  } catch (e) {
    return NextResponse.json({ error: isMissingDbObject(e) ? MIGRATION : 'Грешка при четене' }, { status: 500 })
  }
}

/** PUT /api/ceo/umami-settings — CEO only. An empty password or key keeps the saved one. */
export async function PUT(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = umamiSettingsSchema.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message || 'Невалидни данни' }, { status: 400 })
  const admin = createAdminClient()
  try {
    await saveUmamiSettings(admin, body.data, gate.userId)
  } catch (e) {
    return NextResponse.json({ error: isMissingDbObject(e) ? MIGRATION : 'Грешка при запис' }, { status: 500 })
  }
  // What changed, never the secret itself.
  const changed = Object.keys(body.data).filter(k => body.data[k as keyof typeof body.data] !== undefined && body.data[k as keyof typeof body.data] !== '')
  await logAction({ action: 'ceo_umami_settings_changed', userId: gate.userId, details: changed.join(', ') })
  return NextResponse.json(await readPublicUmamiSettings(admin))
}
