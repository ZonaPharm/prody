/**
 * Настройки → Входящ мейл: the mailbox Prody reads. The password never leaves
 * the server: the screen gets only whether one is saved (tested in settings.test.ts).
 */
import { z } from 'zod'
import { ownCompanies, type OwnCompany } from './direction'

export const DEFAULT_IMAP = { imap_host: 'zonapharm.com', imap_port: 993, imap_secure: true, folder: 'INBOX' }

export type InboxSettingsRow = {
  enabled: boolean
  address: string | null
  imap_host: string | null
  imap_port: number
  imap_secure: boolean
  imap_user: string | null
  imap_pass: string | null
  folder: string
  only_known: boolean
  skipped_senders: SkippedSender[] | null
  /** Our own companies: a document where one of them buys is a delivery. */
  own_companies?: OwnCompany[] | null
  uid_validity: number | null
  last_uid: number
  last_check_at: string | null
  last_check_ok: boolean | null
  last_check_error: string | null
  updated_at?: string | null
}

export type SkippedSender = { email: string; count: number; last_at: string }

export const inboxSettingsSchema = z.object({
  enabled: z.boolean(),
  address: z.string().trim().max(200).optional().default(''),
  imap_host: z.string().trim().min(1, 'Сървър').max(200).regex(/^[a-z0-9.-]+$/i, 'Сървър'),
  imap_port: z.coerce.number().int().min(1).max(65535),
  imap_secure: z.boolean(),
  imap_user: z.string().trim().max(200).optional().default(''),
  /** Empty: keep the saved password. */
  imap_pass: z.string().max(500).optional().default(''),
  folder: z.string().trim().min(1).max(200).optional().default('INBOX'),
  only_known: z.boolean(),
  own_companies: z.array(z.object({
    name: z.string().trim().max(200),
    eik: z.string().trim().max(20).nullable().optional(),
  })).max(20).optional(),
})
export type InboxSettingsInput = z.infer<typeof inboxSettingsSchema>

/** What the screen sees: everything but the password. */
export function publicInboxSettings(row: Partial<InboxSettingsRow> | null) {
  const r = row ?? {}
  return {
    enabled: !!r.enabled,
    address: r.address ?? '',
    imap_host: r.imap_host ?? DEFAULT_IMAP.imap_host,
    imap_port: r.imap_port ?? DEFAULT_IMAP.imap_port,
    imap_secure: r.imap_secure ?? DEFAULT_IMAP.imap_secure,
    imap_user: r.imap_user ?? '',
    imap_pass_set: !!r.imap_pass,
    folder: r.folder ?? DEFAULT_IMAP.folder,
    only_known: r.only_known ?? false,
    skipped_senders: (r.skipped_senders ?? []).slice(0, 30),
    own_companies: ownCompanies(r.own_companies),
    last_check_at: r.last_check_at ?? null,
    last_check_ok: r.last_check_ok ?? null,
    last_check_error: r.last_check_error ?? null,
  }
}
export type PublicInboxSettings = ReturnType<typeof publicInboxSettings>

/** The row to save; the password only when a new one was typed. */
export function inboxSettingsUpdate(input: InboxSettingsInput, previous: Partial<InboxSettingsRow> | null) {
  const out: Record<string, unknown> = {
    enabled: input.enabled,
    address: input.address || null,
    imap_host: input.imap_host.toLowerCase(),
    imap_port: input.imap_port,
    imap_secure: input.imap_secure,
    imap_user: input.imap_user || null,
    folder: input.folder || 'INBOX',
    only_known: input.only_known,
  }
  if (input.own_companies) out.own_companies = ownCompanies(input.own_companies)
  if (input.imap_pass) out.imap_pass = input.imap_pass
  // Another mailbox (or folder): start afresh, from the last few days.
  if (previous && (previous.imap_host !== out.imap_host || previous.imap_user !== out.imap_user || previous.folder !== out.folder)) {
    out.uid_validity = null
    out.last_uid = 0
  }
  return out
}

/** Can the mailbox be read with what is saved? */
export function inboxReady(row: Partial<InboxSettingsRow> | null): row is InboxSettingsRow & { imap_host: string; imap_user: string; imap_pass: string } {
  return !!(row && row.imap_host && row.imap_user && row.imap_pass)
}

/** Adds this check's skipped senders to the list (newest first, at most 30, known ones out). */
export function mergeSkipped(list: SkippedSender[] | null, emails: string[], known: Set<string>, now: string): SkippedSender[] {
  const map = new Map((list ?? []).map(s => [s.email, { ...s }]))
  for (const e of emails) {
    const cur = map.get(e)
    if (cur) { cur.count += 1; cur.last_at = now } else map.set(e, { email: e, count: 1, last_at: now })
  }
  return [...map.values()].filter(s => !known.has(s.email)).sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, 30)
}
