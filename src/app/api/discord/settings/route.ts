import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { activeAdminGate } from '@/lib/errors/admin-gate'
import { logAction } from '@/lib/audit'
import { DISCORD_KINDS, isDiscordWebhookUrl, maskWebhookUrl, testAlert } from '@/lib/discord/format'
import { loadDiscordSettings, postToDiscord } from '@/lib/discord/send'

/**
 * Настройки → Известия: the Discord webhook and which alerts go to it.
 * The address is a secret, so it never comes back to the browser: only a
 * masked form and whether one is set.
 */

const flags = {
  send_errors: z.boolean(),
  send_backup: z.boolean(),
  send_integrity: z.boolean(),
  send_daily_ok: z.boolean(),
  send_ai: z.boolean().optional(),
}

const putSchema = z.object({
  // undefined: keep the saved address; null or '': remove it.
  webhook_url: z.string().trim().max(400).nullable().optional(),
  ...flags,
})

const testSchema = z.object({ webhook_url: z.string().trim().max(400).optional() }).optional()

function view(s: Awaited<ReturnType<typeof loadDiscordSettings>>) {
  return {
    ready: s !== null,
    webhook_set: !!s?.webhook_url,
    webhook_masked: maskWebhookUrl(s?.webhook_url),
    send_errors: s?.send_errors ?? DISCORD_KINDS[0].default,
    send_backup: s?.send_backup ?? DISCORD_KINDS[1].default,
    send_integrity: s?.send_integrity ?? DISCORD_KINDS[2].default,
    send_daily_ok: s?.send_daily_ok ?? DISCORD_KINDS[3].default,
    send_ai: s?.send_ai ?? DISCORD_KINDS[4].default,
  }
}

export async function GET() {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  return NextResponse.json(view(await loadDiscordSettings()))
}

export async function PUT(request: NextRequest) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  let raw: unknown
  try { raw = await request.json() } catch { return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 }) }
  const parsed = putSchema.safeParse(raw)
  if (!parsed.success) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  const b = parsed.data

  const update: Record<string, unknown> = {
    send_errors: b.send_errors,
    send_backup: b.send_backup,
    send_integrity: b.send_integrity,
    send_daily_ok: b.send_daily_ok,
    updated_at: new Date().toISOString(),
    updated_by: gate.profile.id,
  }
  // The column arrives with migration 20261230_ai_assistant_roles; before it, leave it out.
  if (b.send_ai !== undefined && (await loadDiscordSettings())?.send_ai !== undefined) update.send_ai = b.send_ai
  if (b.webhook_url !== undefined) {
    const url = b.webhook_url || null
    if (url !== null && !isDiscordWebhookUrl(url)) {
      return NextResponse.json({
        error: 'Това не е адрес на Discord webhook. Трябва да започва с https://discord.com/api/webhooks/',
      }, { status: 400 })
    }
    update.webhook_url = url
  }

  const { error } = await (createAdminClient().from('discord_settings') as any)
    .upsert({ id: 1, ...update }, { onConflict: 'id' })
  if (error) {
    console.error('discord settings save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
  }

  const saved = await loadDiscordSettings()
  const ticked = DISCORD_KINDS.filter(k => saved?.[k.column]).map(k => k.label)
  await logAction({
    action: 'settings_update',
    userId: gate.profile.id,
    userName: gate.profile.display_name,
    details: `Discord известия: ${saved?.webhook_url ? 'адрес зададен' : 'без адрес'}; ${ticked.length ? ticked.join(', ') : 'нищо отметнато'}`,
  })
  return NextResponse.json(view(saved))
}

/** „Изпрати проба“: to the address in the field if there is one, else to the saved one. */
export async function POST(request: NextRequest) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  let raw: unknown = undefined
  try { raw = await request.json() } catch { /* no body: the saved address */ }
  const parsed = testSchema.safeParse(raw)
  if (!parsed.success) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })

  const typed = parsed.data?.webhook_url
  const url = typed ? typed : (await loadDiscordSettings())?.webhook_url
  if (!url) return NextResponse.json({ error: 'Няма въведен адрес' }, { status: 400 })
  if (!isDiscordWebhookUrl(url)) {
    return NextResponse.json({ error: 'Това не е адрес на Discord webhook.' }, { status: 400 })
  }
  const ok = await postToDiscord(url, testAlert(gate.profile.display_name || 'админ'))
  if (!ok) return NextResponse.json({ error: 'Discord не прие съобщението. Проверете адреса.' }, { status: 502 })
  return NextResponse.json({ ok: true })
}
