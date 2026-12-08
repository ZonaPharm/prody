import { createAdminClient } from '@/lib/supabase/admin'
import { rawConsoleError } from '@/lib/errors/server'
import { discordPayload, isDiscordWebhookUrl, type DiscordAlert, type DiscordKind } from './format'

export interface DiscordSettings {
  webhook_url: string | null
  send_errors: boolean
  send_backup: boolean
  send_integrity: boolean
  send_daily_ok: boolean
  /** Before migration 20261230_ai_assistant_roles there is no such column. */
  send_ai?: boolean
}

/**
 * The one row of discord_settings. Null when it cannot be read, e.g. before
 * migration 20261219_discord_alerts: then nothing goes to Discord, nothing breaks.
 * Never throws.
 */
export async function loadDiscordSettings(): Promise<DiscordSettings | null> {
  try {
    const { data, error } = await (createAdminClient().from('discord_settings') as any)
      .select('*')
      .eq('id', 1).maybeSingle()
    if (error || !data) return null
    return data as DiscordSettings
  } catch {
    return null
  }
}

/** Whether this kind of alert goes out: an address is set and its tick is on. */
export function discordWants(s: DiscordSettings | null, kind: DiscordKind): s is DiscordSettings & { webhook_url: string } {
  if (!s || !isDiscordWebhookUrl(s.webhook_url)) return false
  // send_ai is missing before its migration: on by default, like its tick.
  const v = s[`send_${kind}` as const]
  return v === undefined ? kind === 'ai' : !!v
}

/**
 * Posts one alert to a webhook. True when Discord took it. Never throws, and
 * reports its own failures only to the original console: a Discord outage
 * must not become an app error that asks for another Discord message.
 */
export async function postToDiscord(url: string, alert: DiscordAlert): Promise<boolean> {
  if (!isDiscordWebhookUrl(url)) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discordPayload(alert)),
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    })
    if (!res.ok) {
      rawConsoleError(`discord: webhook answered ${res.status}`)
      return false
    }
    return true
  } catch (e) {
    rawConsoleError('discord: webhook failed:', e instanceof Error ? e.message : String(e))
    return false
  }
}

/**
 * Sends the alert if Настройки → Известия has an address and this kind ticked.
 * Null: not wanted (nothing tried). Never throws.
 */
export async function sendDiscordAlert(alert: DiscordAlert, settings?: DiscordSettings | null): Promise<boolean | null> {
  const s = settings === undefined ? await loadDiscordSettings() : settings
  if (!discordWants(s, alert.kind)) return null
  return postToDiscord(s.webhook_url, alert)
}
