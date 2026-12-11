import { z } from 'zod'
import { credsFromEnv, makeCreds, type Creds } from './umami'

/**
 * „Онлайн магазин“ → Настройки на Umami (Владимир, 2026-12-11): the CEO sets
 * the Umami address, user, password or API key and the shop's site in Prody,
 * so they can change without a new deploy. The password and the API key are
 * secrets: written from the screen, never sent back to a browser — the screen
 * only learns whether one is saved. Nothing saved → Vercel env.
 * Table umami_settings, one row, service role only.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

type Row = { url: string | null; username: string | null; password: string | null; api_key: string | null; website_id: string | null; updated_at?: string | null }

export const umamiSettingsSchema = z.object({
  url: z.string().trim().max(300).regex(/^(https?:\/\/[^\s]+)?$/, 'Адресът започва с https://').nullish(),
  username: z.string().trim().max(200).nullish(),
  /** Empty or missing keeps the saved one. */
  password: z.string().max(500).nullish(),
  api_key: z.string().trim().max(500).nullish(),
  website_id: z.string().trim().max(100).nullish(),
  clear_password: z.boolean().optional(),
  clear_api_key: z.boolean().optional(),
})
export type UmamiSettingsInput = z.infer<typeof umamiSettingsSchema>

export type PublicUmamiSettings = {
  url: string
  username: string
  website_id: string
  password_set: boolean
  api_key_set: boolean
  /** Where the settings in use come from. */
  source: 'prody' | 'env' | 'none'
  updated_at: string | null
}

const has = (v: unknown) => typeof v === 'string' && v.length > 0

function credsFromRow(row: Row | null): Creds | null {
  if (!row) return null
  return makeCreds({ url: row.url, websiteId: row.website_id || process.env.UMAMI_WEBSITE_ID, apiKey: row.api_key, username: row.username, password: row.password })
}

async function readRow(admin: Db): Promise<Row | null> {
  const { data, error } = await admin.from('umami_settings').select('url, username, password, api_key, website_id, updated_at').eq('id', true).maybeSingle()
  if (error) throw error
  return (data as Row | null) ?? null
}

/** The settings in use: saved in Prody when complete, else env. A missing table means env. */
export async function loadUmamiCreds(admin: Db): Promise<Creds | null> {
  let row: Row | null = null
  try { row = await readRow(admin) } catch { /* no table yet: env */ }
  return credsFromRow(row) ?? credsFromEnv()
}

/** What the screen may see: everything but the password and the key. */
export function publicUmamiSettings(row: Row | null): PublicUmamiSettings {
  const fromRow = credsFromRow(row)
  return {
    url: row?.url || '',
    username: row?.username || '',
    website_id: row?.website_id || '',
    password_set: has(row?.password),
    api_key_set: has(row?.api_key),
    source: fromRow ? 'prody' : credsFromEnv() ? 'env' : 'none',
    updated_at: row?.updated_at ?? null,
  }
}

export async function readPublicUmamiSettings(admin: Db): Promise<PublicUmamiSettings> {
  return publicUmamiSettings(await readRow(admin))
}

/** What to write: the fields sent; a secret only when a new one was typed, or cleared on request. */
export function umamiSettingsUpdate(input: UmamiSettingsInput): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const key of ['url', 'username', 'website_id'] as const) {
    const v = input[key]
    if (v !== undefined) out[key] = v === null || v === '' ? null : v
  }
  if (input.clear_password) out.password = null
  else if (has(input.password)) out.password = input.password
  if (input.clear_api_key) out.api_key = null
  else if (has(input.api_key)) out.api_key = input.api_key
  return out
}

export async function saveUmamiSettings(admin: Db, input: UmamiSettingsInput, userId: string): Promise<void> {
  const { error } = await admin.from('umami_settings')
    .upsert({ id: true, ...umamiSettingsUpdate(input), updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) throw error
}
