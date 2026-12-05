import { createHmac } from 'node:crypto'

/**
 * Our own Jitsi (Coolify, server Libra) lets a person into a room only with a
 * token that this server signs (Jitsi "JWT" auth, HS256 with a shared secret).
 * So nobody outside Prody can use the rooms, and the room in the token is the
 * only room it opens.
 *
 *   JITSI_DOMAIN      meet.blv.bg (no https://)
 *   JITSI_APP_ID      prody  (= JWT_APP_ID / JWT_ACCEPTED_ISSUERS in Jitsi)
 *   JITSI_APP_SECRET  the same value as JWT_APP_SECRET in Jitsi
 *
 * Without JITSI_DOMAIN and JITSI_APP_SECRET „Срещи“ is hidden everywhere, so
 * production stays as it is until both are set there.
 */

export type MeetingsEnv = {
  JITSI_DOMAIN?: string
  JITSI_APP_ID?: string
  JITSI_APP_SECRET?: string
  [key: string]: string | undefined
}

export type JitsiConfig = { domain: string; appId: string; secret: string }

/** The audience Jitsi accepts (JWT_ACCEPTED_AUDIENCES=jitsi in Coolify). */
export const JITSI_AUDIENCE = 'jitsi'

export function meetingsConfig(env: MeetingsEnv = process.env): JitsiConfig | null {
  const domain = (env.JITSI_DOMAIN ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase()
  const secret = (env.JITSI_APP_SECRET ?? '').trim()
  if (!domain || !/^[a-z0-9.-]+(:\d+)?$/.test(domain) || secret.length < 16) return null
  return { domain, appId: (env.JITSI_APP_ID ?? '').trim() || 'prody', secret }
}

export function meetingsEnabled(env: MeetingsEnv = process.env): boolean {
  return meetingsConfig(env) !== null
}

/**
 * The room that is always open („Стая Зона Фарма“). Its name is made from the
 * secret, so nobody can guess it even if the server lets guests in (needed for
 * Jibri recordings): zonapharm-<16 letters and digits>, never "_".
 */
export function commonRoom(cfg: JitsiConfig): string {
  return `zonapharm-${createHmac('sha256', cfg.secret).update('prody-common-room').digest('hex').slice(0, 16)}`
}

/** Longest a token may live (the server allows at most 2 hours). */
export const TOKEN_TTL_SEC = 2 * 3600

export type TokenUser = { id: string; name: string; email?: string | null; moderator: boolean }

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url')
}

/**
 * A token for one person and one room (spec of meet.blv.bg, 2026-12-05):
 * aud 'jitsi', iss = app id, sub = the Jitsi host, room = this room only, valid
 * at most 2 hours (made again on every „Влез“; Jitsi checks it only when one
 * enters). nbf is 10 seconds back for clocks that are a bit off. Whether the
 * person is a moderator is decided on the server, from their role.
 */
export function signJitsiToken(
  cfg: JitsiConfig,
  room: string,
  user: TokenUser,
  nowSec: number = Math.floor(Date.now() / 1000),
  ttlSec = TOKEN_TTL_SEC,
): string {
  const header = { alg: 'HS256', typ: 'JWT' }
  const payload = {
    aud: JITSI_AUDIENCE,
    iss: cfg.appId,
    sub: cfg.domain.replace(/:\d+$/, ''),
    room,
    iat: nowSec,
    nbf: nowSec - 10,
    exp: nowSec + Math.min(ttlSec, TOKEN_TTL_SEC),
    context: {
      user: {
        id: user.id,
        name: user.name,
        ...(user.email ? { email: user.email } : {}),
        moderator: user.moderator,
      },
      // Only moderators (admins) may start a recording (Jibri).
      features: {
        recording: user.moderator,
        livestreaming: false,
        transcription: false,
        'outbound-call': false,
      },
    },
  }
  const body = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`
  const sig = createHmac('sha256', cfg.secret).update(body).digest('base64url')
  return `${body}.${sig}`
}

/** The meeting in a tab of its own: https://<host>/<room>?jwt=<token>. */
export function meetingUrl(cfg: JitsiConfig, room: string, jwt: string): string {
  return `https://${cfg.domain}/${encodeURIComponent(room)}?jwt=${encodeURIComponent(jwt)}`
}
