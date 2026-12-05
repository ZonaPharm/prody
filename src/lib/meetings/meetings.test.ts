import { createHash, createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { commonRoom, meetingsConfig, meetingsEnabled, meetingUrl, signJitsiToken, TOKEN_TTL_SEC } from './jitsi'
import { canWatch, hookAuthorized, hookSecretOf, isSafePath, recordingHookSchema, recordingsConfig, signedRecordingUrl, sizeText } from './recordings'
import {
  canCancel,
  canJoin,
  helpTitle,
  meetingHelpText,
  requestError,
  meetingInvitedText,
  meetingsAreaOf,
  meetingState,
  meetingTasks,
  newRoomName,
  scheduleSchema,
  sofiaHHMM,
  sofiaToIso,
  startsTooEarly,
  type Meeting,
} from './meetings'

const SECRET = 'a-long-enough-test-secret-1234567890'

function meeting(p: Partial<Meeting> = {}): Meeting {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Нови продукти',
    notes: null,
    starts_at: '2026-12-08T08:00:00.000Z', // 10:00 in Sofia (winter, UTC+2)
    duration_min: 60,
    room: 'prody-abcdefghijkm',
    audience: 'some',
    created_by: 'admin',
    cancelled_at: null,
    ...p,
  }
}

const at = (iso: string) => new Date(iso).getTime()

describe('meetingsConfig', () => {
  it('is off until the domain and the secret are set', () => {
    expect(meetingsConfig({})).toBeNull()
    expect(meetingsConfig({ JITSI_DOMAIN: 'meet.zonapharm.com' })).toBeNull()
    expect(meetingsConfig({ JITSI_DOMAIN: 'meet.zonapharm.com', JITSI_APP_SECRET: 'short' })).toBeNull()
    expect(meetingsEnabled({ JITSI_APP_SECRET: SECRET })).toBe(false)
  })
  it('takes the domain with or without https:// and defaults the app id to prody', () => {
    expect(meetingsConfig({ JITSI_DOMAIN: 'https://Meet.ZonaPharm.com/', JITSI_APP_SECRET: SECRET }))
      .toEqual({ domain: 'meet.zonapharm.com', appId: 'prody', secret: SECRET })
  })
  it('refuses a domain with a path or spaces', () => {
    expect(meetingsConfig({ JITSI_DOMAIN: 'meet.x.com/room', JITSI_APP_SECRET: SECRET })).toBeNull()
    expect(meetingsConfig({ JITSI_DOMAIN: 'meet x.com', JITSI_APP_SECRET: SECRET })).toBeNull()
  })
})

describe('signJitsiToken', () => {
  const cfg = { domain: 'meet.blv.bg', appId: 'prody', secret: SECRET }
  const token = signJitsiToken(cfg, 'prody-room', { id: 'u1', name: 'Мира', email: 'm@x.bg', moderator: true }, 1_000_000, 3600)
  const [h, p, s] = token.split('.')

  it('is an HS256 token signed with the shared secret', () => {
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT' })
    expect(s).toBe(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url'))
  })
  it('opens only its room, for our app, for a limited time', () => {
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
    expect(claims).toEqual({
      aud: 'jitsi', iss: 'prody', sub: 'meet.blv.bg', room: 'prody-room', iat: 1_000_000, nbf: 999_990, exp: 1_003_600,
      context: {
        user: { id: 'u1', name: 'Мира', email: 'm@x.bg', moderator: true },
        features: { recording: true, livestreaming: false, transcription: false, 'outbound-call': false },
      },
    })
  })
  it('never lives longer than 2 hours', () => {
    const long = signJitsiToken(cfg, 'prody-room', { id: 'u1', name: 'Мира', moderator: false }, 1_000_000, 99_999)
    const claims = JSON.parse(Buffer.from(long.split('.')[1], 'base64url').toString())
    expect(claims.exp - claims.iat).toBe(TOKEN_TTL_SEC)
    expect(TOKEN_TTL_SEC).toBe(7200)
    expect(claims.context.user.moderator).toBe(false)
    expect(claims.context.features.recording).toBe(false)
  })
  it('opens in a tab of its own as https://<host>/<room>?jwt=<token>', () => {
    expect(meetingUrl(cfg, 'prody-room', 'a.b.c')).toBe('https://meet.blv.bg/prody-room?jwt=a.b.c')
  })
  it('a different secret gives a different signature', () => {
    const other = signJitsiToken({ ...cfg, secret: `${SECRET}x` }, 'prody-room', { id: 'u1', name: 'Мира', moderator: true }, 1_000_000, 3600)
    expect(other.split('.')[2]).not.toBe(s)
  })
})

describe('sofiaToIso', () => {
  it('reads the day and hour as Sofia time, in winter and in summer', () => {
    expect(sofiaToIso('2026-12-08', '10:00')).toBe('2026-12-08T08:00:00.000Z')
    expect(sofiaToIso('2026-07-01', '10:00')).toBe('2026-07-01T07:00:00.000Z')
  })
  it('handles the days the clocks change', () => {
    expect(sofiaToIso('2026-03-29', '12:00')).toBe('2026-03-29T09:00:00.000Z')
    expect(sofiaToIso('2026-10-25', '12:00')).toBe('2026-10-25T10:00:00.000Z')
  })
  it('round trips with sofiaHHMM', () => {
    expect(sofiaHHMM(sofiaToIso('2026-12-08', '09:30'))).toBe('09:30')
  })
})

describe('meetingState and canJoin', () => {
  const m = meeting()
  const today = '2026-12-08'

  it('opens 15 minutes before the start and closes 30 minutes after the end', () => {
    expect(meetingState(m, at('2026-12-08T07:44:00Z'), today)).toBe('today')
    expect(meetingState(m, at('2026-12-08T07:45:00Z'), today)).toBe('open')
    expect(meetingState(m, at('2026-12-08T09:30:00Z'), today)).toBe('open')
    expect(meetingState(m, at('2026-12-08T09:31:00Z'), today)).toBe('over')
    expect(meetingState(m, at('2026-12-07T08:00:00Z'), '2026-12-07')).toBe('later')
  })
  it('a cancelled meeting is cancelled whatever the time', () => {
    expect(meetingState(meeting({ cancelled_at: '2026-12-07T10:00:00Z' }), at('2026-12-08T08:00:00Z'), today)).toBe('cancelled')
  })
  it('the invited enter only while it is open', () => {
    expect(canJoin(m, { invited: true, admin: false }, at('2026-12-08T08:10:00Z'), today)).toEqual({ ok: true })
    const early = canJoin(m, { invited: true, admin: false }, at('2026-12-08T06:00:00Z'), today)
    expect(early.ok).toBe(false)
    expect(!early.ok && early.error).toContain('днес, 10:00')
  })
  it('someone not invited cannot enter, an admin can, even early', () => {
    expect(canJoin(m, { invited: false, admin: false }, at('2026-12-08T08:10:00Z'), today)).toMatchObject({ ok: false, status: 403 })
    expect(canJoin(m, { invited: false, admin: true }, at('2026-12-08T06:00:00Z'), today)).toEqual({ ok: true })
  })
  it('nobody enters a cancelled or finished meeting, not even an admin', () => {
    expect(canJoin(meeting({ cancelled_at: 'x' }), { invited: true, admin: true }, at('2026-12-08T08:10:00Z'), today))
      .toMatchObject({ ok: false, status: 409 })
    expect(canJoin(m, { invited: true, admin: true }, at('2026-12-08T12:00:00Z'), today)).toMatchObject({ ok: false, status: 409 })
  })
})

describe('meetingTasks', () => {
  const today = '2026-12-08'
  const now = at('2026-12-08T06:00:00Z') // 8:00 in Sofia

  it('today is to do with a link that opens it, later days are coming, the rest is not shown', () => {
    const tasks = meetingTasks([
      meeting({ id: 'later', starts_at: '2026-12-10T08:00:00Z' }),
      meeting({ id: 'today' }),
      meeting({ id: 'far', starts_at: '2026-12-30T08:00:00Z' }),
      meeting({ id: 'gone', cancelled_at: 'x' }),
      meeting({ id: 'past', starts_at: '2026-12-07T08:00:00Z' }),
    ], now, today, 'seller')
    expect(tasks.map(t => [t.key, t.tone])).toEqual([['meeting:today', 'do'], ['meeting:later', 'coming']])
    expect(tasks[0]).toMatchObject({ when: 'днес, 10:00', href: '/my-meetings?join=today', icon: 'video', cta: 'Виж срещата' })
  })
  it('a meeting that can be entered now says so, admins open it in their area', () => {
    const [t] = meetingTasks([meeting()], at('2026-12-08T07:55:00Z'), today, 'admin')
    expect(t).toMatchObject({ label: 'Среща сега', cta: 'Влез в срещата', href: '/meetings?join=11111111-1111-4111-8111-111111111111' })
  })
})

describe('scheduleSchema', () => {
  const ok = { title: ' Среща ', date: '2026-12-08', time: '10:30', duration_min: 60, audience: 'all' }
  it('accepts a meeting for everyone without a list', () => {
    const r = scheduleSchema.safeParse(ok)
    expect(r.success && r.data.title).toBe('Среща')
  })
  it('needs people when only some are invited', () => {
    expect(scheduleSchema.safeParse({ ...ok, audience: 'some' }).success).toBe(false)
    expect(scheduleSchema.safeParse({ ...ok, audience: 'some', invitees: ['11111111-1111-4111-8111-111111111111'] }).success).toBe(true)
  })
  it('refuses a bad hour, no title or a meeting over 8 hours', () => {
    expect(scheduleSchema.safeParse({ ...ok, time: '25:00' }).success).toBe(false)
    expect(scheduleSchema.safeParse({ ...ok, title: '  ' }).success).toBe(false)
    expect(scheduleSchema.safeParse({ ...ok, duration_min: 600 }).success).toBe(false)
  })
  it('a meeting cannot start in the past', () => {
    expect(startsTooEarly('2026-12-08T08:00:00Z', at('2026-12-08T08:04:00Z'))).toBe(false)
    expect(startsTooEarly('2026-12-08T08:00:00Z', at('2026-12-08T08:06:00Z'))).toBe(true)
  })
})

describe('the rest', () => {
  it('room names are long, lowercase and fit the database check', () => {
    const name = newRoomName()
    expect(name).toMatch(/^prody-[a-z0-9]{16}$/)
    expect(name).toMatch(/^[a-z0-9-]{6,64}$/)
  })
  it('the invitation says when, who invites and how to enter', () => {
    const t = meetingInvitedText(meeting({ notes: 'Донесете списък.' }), 'Мира', '2026-12-08')
    expect(t.kind).toBe('meeting_invited')
    expect(t.title).toBe('Среща днес, 10:00: Нови продукти')
    expect(t.body).toContain('Кани те Мира.')
    expect(t.body).toContain('Донесете списък.')
  })
  it('admins and Офис open „Срещи“ in the admin area, sellers in theirs', () => {
    expect(meetingsAreaOf({ role: 'admin' })).toBe('admin')
    expect(meetingsAreaOf({ role: 'seller', roles: ['office', 'driver'] })).toBe('admin')
    expect(meetingsAreaOf({ role: 'seller', roles: ['seller'] })).toBe('seller')
  })
})

describe('help from a store', () => {
  const admins = new Set(['a1', 'a2'])
  it('someone in a store may ask for a meeting with admins only', () => {
    expect(requestError('some', ['a1', 'me'], admins, 'me')).toBeNull()
    expect(requestError('some', ['a1', 's2'], admins, 'me')).toBe('Можеш да поканиш само администратори.')
    expect(requestError('all', [], admins, 'me')).toBe('Можеш да поканиш само администратори.')
    expect(requestError('some', ['me'], admins, 'me')).toBe('Избери поне един администратор.')
  })
  it('whoever scheduled a meeting may cancel it, as may any admin', () => {
    expect(canCancel({ created_by: 'me' }, { id: 'me', admin: false })).toBe(true)
    expect(canCancel({ created_by: 'other' }, { id: 'me', admin: false })).toBe(false)
    expect(canCancel({ created_by: 'other' }, { id: 'me', admin: true })).toBe(true)
  })
  it('the admins read who needs help and where', () => {
    expect(helpTitle('Петя', 'Ботев')).toBe('Помощ за Петя (Ботев)')
    expect(helpTitle('Петя', null)).toBe('Помощ за Петя')
    const t = meetingHelpText(meeting({ notes: 'Не мога да приема пратка' }), 'Петя')
    expect(t).toMatchObject({ kind: 'meeting_invited', title: 'Петя иска помощ сега' })
    expect(t.body).toContain('Не мога да приема пратка')
  })
})

describe('recordings', () => {
  const env = { JITSI_DOMAIN: 'meet.blv.bg', JITSI_APP_SECRET: SECRET, RECORDINGS_LINK_SECRET: 'rec-secret-1234567890' }

  it('are off until the link secret is set, then served from the Jitsi host', () => {
    expect(recordingsConfig({ JITSI_DOMAIN: 'meet.blv.bg', JITSI_APP_SECRET: SECRET })).toBeNull()
    expect(recordingsConfig(env)).toEqual({ baseUrl: 'https://meet.blv.bg/rec', secret: 'rec-secret-1234567890' })
    expect(recordingsConfig({ ...env, RECORDINGS_BASE_URL: 'https://files.blv.bg/zapisi/' })?.baseUrl).toBe('https://files.blv.bg/zapisi')
  })
  it('a link is what nginx secure_link checks: md5 of expires, path and secret', () => {
    const cfg = recordingsConfig(env)!
    const url = signedRecordingUrl(cfg, 'abc/prody-x_2026-12-08.mp4', 1_000_000, 3600)
    const want = createHash('md5').update('1003600/rec/abc/prody-x_2026-12-08.mp4 rec-secret-1234567890').digest('base64url')
    expect(url).toBe(`https://meet.blv.bg/rec/abc/prody-x_2026-12-08.mp4?md5=${want}&expires=1003600`)
    expect(want).not.toContain('=')
  })
  it('never signs a path that climbs out of the folder', () => {
    expect(isSafePath('../etc/passwd')).toBe(false)
    expect(isSafePath('a/../../b.mp4')).toBe(false)
    expect(isSafePath('/abs.mp4')).toBe(false)
    expect(isSafePath('a b.mp4')).toBe(false)
    expect(() => signedRecordingUrl(recordingsConfig(env)!, '../x', 1)).toThrow()
  })
  it('the server call needs the exact secret, in X-Hook-Secret or as Bearer', () => {
    const e = { MEETINGS_HOOK_SECRET: 'hook-secret-1234567890' }
    const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })
    expect(hookAuthorized(hookSecretOf(h({ 'x-hook-secret': 'hook-secret-1234567890' })), e)).toBe(true)
    expect(hookAuthorized(hookSecretOf(h({ authorization: 'Bearer hook-secret-1234567890' })), e)).toBe(true)
    expect(hookAuthorized(hookSecretOf(h({ 'x-hook-secret': 'hook-secret-123456789' })), e)).toBe(false)
    expect(hookAuthorized(hookSecretOf(h({})), e)).toBe(false)
    expect(hookAuthorized('hook-secret-1234567890', {})).toBe(false)
  })
  it('the server call carries a room and a safe path under /rec/', () => {
    const ok = recordingHookSchema.safeParse({ room: 'prody-x7f2k9q1', path: 'test-uuid/prody-x7f2k9q1_2026-12-05-11-57-12.mp4', size: 1024 })
    expect(ok.success && ok.data).toEqual({ room: 'prody-x7f2k9q1', path: 'test-uuid/prody-x7f2k9q1_2026-12-05-11-57-12.mp4', size: 1024 })
    const old = recordingHookSchema.safeParse({ room: 'prody-abc', file: 'x/prody-abc_1.mp4' })
    expect(old.success && old.data.path).toBe('x/prody-abc_1.mp4')
    expect(recordingHookSchema.safeParse({ room: 'prody abc', path: 'x.mp4' }).success).toBe(false)
    expect(recordingHookSchema.safeParse({ room: 'prody-abc', path: '../x.mp4' }).success).toBe(false)
    expect(recordingHookSchema.safeParse({ room: 'prody-abc' }).success).toBe(false)
  })
  it('the open room has a name nobody can guess, without "_"', () => {
    const cfg = meetingsConfig({ JITSI_DOMAIN: 'meet.blv.bg', JITSI_APP_SECRET: SECRET })!
    expect(commonRoom(cfg)).toMatch(/^zonapharm-[a-f0-9]{16}$/)
    expect(commonRoom(cfg)).toBe(commonRoom(cfg))
    expect(commonRoom({ ...cfg, secret: SECRET + 'x' })).not.toBe(commonRoom(cfg))
  })
  it('only the invited and admins watch; the open room is for admins', () => {
    expect(canWatch({ meeting_id: 'm' }, { admin: false, invited: true })).toBe(true)
    expect(canWatch({ meeting_id: 'm' }, { admin: false, invited: false })).toBe(false)
    expect(canWatch({ meeting_id: null }, { admin: false, invited: true })).toBe(false)
    expect(canWatch({ meeting_id: null }, { admin: true, invited: false })).toBe(true)
  })
  it('says the size the way people read it', () => {
    expect(sizeText(350_000_000)).toBe('350 MB')
    expect(sizeText(1_234_000_000)).toBe('1,2 GB')
    expect(sizeText(null)).toBe('')
  })
})
