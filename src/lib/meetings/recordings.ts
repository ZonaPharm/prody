import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { NotificationText } from '@/lib/deliveries/notify-text'
import { meetingsConfig, type MeetingsEnv } from './jitsi'

/**
 * Записи (Владимир, 2026-12-05): Jibri records on the Jitsi server and keeps the
 * files there (Libra, his choice: „където е Jitsi“). The web server of Jitsi
 * serves them under /rec/ only with a link that Prody signs and that works for a
 * short time (nginx secure_link: md5 of expires + path + secret).
 *
 *   RECORDINGS_LINK_SECRET  same value as in the nginx config on the server
 *   RECORDINGS_BASE_URL     optional, default https://<JITSI_DOMAIN>/rec
 *   MEETINGS_HOOK_SECRET    the server sends it when a recording is ready
 */

export type RecordingsEnv = MeetingsEnv & {
  RECORDINGS_LINK_SECRET?: string
  RECORDINGS_BASE_URL?: string
  MEETINGS_HOOK_SECRET?: string
}

export type RecordingsConfig = { baseUrl: string; secret: string }

export function recordingsConfig(env: RecordingsEnv = process.env): RecordingsConfig | null {
  const secret = (env.RECORDINGS_LINK_SECRET ?? '').trim()
  if (secret.length < 16) return null
  const jitsi = meetingsConfig(env)
  const base = (env.RECORDINGS_BASE_URL ?? '').trim().replace(/\/+$/, '') || (jitsi ? `https://${jitsi.domain}/rec` : '')
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[A-Za-z0-9/_.-]*)?$/i.test(base)) return null
  return { baseUrl: base, secret }
}

/** How long a link to a recording works. */
export const LINK_TTL_SEC = 3 * 3600

/** A path under the recordings folder: letters, digits, / _ . - and no "..". */
export function isSafePath(p: string): boolean {
  return p.length > 0 && p.length <= 300 && /^[A-Za-z0-9][A-Za-z0-9/_.-]*$/.test(p) && !p.includes('..')
}

/**
 * The link nginx lets through: `secure_link $arg_md5,$arg_expires;` with
 * `secure_link_md5 "$secure_link_expires$uri <secret>";`.
 */
export function signedRecordingUrl(cfg: RecordingsConfig, filePath: string, nowSec: number, ttlSec = LINK_TTL_SEC): string {
  if (!isSafePath(filePath)) throw new Error('bad recording path')
  const base = new URL(cfg.baseUrl)
  const uri = `${base.pathname.replace(/\/+$/, '')}/${filePath}`
  const expires = nowSec + ttlSec
  const md5 = createHash('md5').update(`${expires}${uri} ${cfg.secret}`).digest('base64url')
  return `${base.origin}${uri}?md5=${md5}&expires=${expires}`
}

/** Bearer check for the server's „the recording is ready“ call. */
export function hookAuthorized(header: string | null, env: RecordingsEnv = process.env): boolean {
  const secret = (env.MEETINGS_HOOK_SECRET ?? '').trim()
  if (secret.length < 16 || !header) return false
  const want = Buffer.from(`Bearer ${secret}`)
  const got = Buffer.from(header.trim())
  return want.length === got.length && timingSafeEqual(want, got)
}

export const recordingHookSchema = z.object({
  room: z.string().trim().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  file: z.string().trim().refine(isSafePath, 'bad path'),
  size: z.number().int().nonnegative().optional().nullable(),
})

/** Who may watch: admins always; everyone else only what they were invited to. */
export function canWatch(rec: { meeting_id: string | null }, who: { admin: boolean; invited: boolean }): boolean {
  if (who.admin) return true
  return rec.meeting_id !== null && who.invited
}

export function recordingReadyText(title: string): NotificationText {
  return {
    kind: 'meeting_recording',
    title: `Записът е готов: ${title}`.slice(0, 300),
    body: 'Гледай го в „Срещи“.',
  }
}

/** "1,2 GB", "350 MB". */
export function sizeText(bytes: number | null | undefined): string {
  if (!bytes) return ''
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`
}
