/**
 * „Срещи“: the rules, without a database (meetings.test.ts). data.ts reads and
 * writes; the API routes and pages use both.
 *
 *  - The room that is always open: everyone signed in may enter at any time.
 *  - A scheduled meeting: the invited may enter from JOIN_EARLY_MIN before the
 *    start until JOIN_LATE_MIN after the planned end; admins (who run meetings)
 *    may enter any time before it is over. A cancelled meeting cannot be entered.
 */

import { z } from 'zod'
import type { Task } from '@/lib/deliveries/tasks'
import type { NotificationText } from '@/lib/deliveries/notify-text'
import { whenText } from '@/lib/deliveries/notify-text'

export const COMMON_ROOM_NAME = 'Стая Зона Фарма'

export const JOIN_EARLY_MIN = 15
export const JOIN_LATE_MIN = 30
/** How far ahead a meeting shows in „Задачи“. */
export const TASK_DAYS_AHEAD = 7

export type Meeting = {
  id: string
  title: string
  notes: string | null
  starts_at: string
  duration_min: number
  room: string
  audience: 'all' | 'some'
  created_by: string
  creator_name?: string | null
  cancelled_at: string | null
  /** Start recording when an admin enters (migration 20261213_meeting_recordings). */
  record?: boolean
}

const MIN = 60_000

export function endsAt(m: Pick<Meeting, 'starts_at' | 'duration_min'>): number {
  return new Date(m.starts_at).getTime() + m.duration_min * MIN
}

export type MeetingState = 'cancelled' | 'over' | 'open' | 'today' | 'later'

/** open = may be entered now; today = later today; later = another day. */
export function meetingState(m: Meeting, now: number, today: string): MeetingState {
  if (m.cancelled_at) return 'cancelled'
  const start = new Date(m.starts_at).getTime()
  if (now > endsAt(m) + JOIN_LATE_MIN * MIN) return 'over'
  if (now >= start - JOIN_EARLY_MIN * MIN) return 'open'
  return sofiaDayOf(m.starts_at) === today ? 'today' : 'later'
}

export type JoinCheck = { ok: true } | { ok: false; status: number; error: string }

/** May this person enter this meeting now? */
export function canJoin(m: Meeting, who: { invited: boolean; admin: boolean }, now: number, today: string): JoinCheck {
  const state = meetingState(m, now, today)
  if (state === 'cancelled') return { ok: false, status: 409, error: 'Срещата е отменена.' }
  if (state === 'over') return { ok: false, status: 409, error: 'Срещата вече свърши.' }
  if (who.admin) return { ok: true }
  if (!who.invited) return { ok: false, status: 403, error: 'Не си поканен на тази среща.' }
  if (state !== 'open') {
    return {
      ok: false,
      status: 409,
      error: `Срещата е ${whenText(sofiaDayOf(m.starts_at), sofiaHHMM(m.starts_at), today)}. Влиза се ${JOIN_EARLY_MIN} минути преди началото.`,
    }
  }
  return { ok: true }
}

/** YYYY-MM-DD of a moment in Europe/Sofia. */
export function sofiaDayOf(iso: string | number | Date): string {
  return new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
}

/** HH:MM of a moment in Europe/Sofia. */
export function sofiaHHMM(iso: string | number | Date): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** Offset of Europe/Sofia from UTC at this moment, in minutes (120 or 180). */
function sofiaOffsetMin(utcMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Sofia',
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMs))
  const get = (t: string) => Number(parts.find(p => p.type === t)?.value)
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return Math.round((asUtc - utcMs) / MIN)
}

/** "2026-12-08" + "10:30" in Sofia → the moment, as an ISO string. */
export function sofiaToIso(date: string, time: string): string {
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  let utc = guess - sofiaOffsetMin(guess) * MIN
  // Around the change of the clocks the offset at the result can differ: once more.
  utc = guess - sofiaOffsetMin(utc) * MIN
  return new Date(utc).toISOString()
}

/**
 * A room name nobody can guess: prody-<16 letters and digits> (server spec 05.12:
 * 16+ of [a-z0-9]; never "_", which splits the recording file names).
 */
export function newRoomName(random: () => number = Math.random): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789'
  let s = ''
  for (let i = 0; i < 16; i++) s += chars[Math.floor(random() * chars.length)]
  return `prody-${s}`
}

export const scheduleSchema = z
  .object({
    title: z.string().trim().min(1, 'Напиши тема на срещата').max(200, 'Темата е твърде дълга'),
    notes: z.string().trim().max(2000, 'Бележката е твърде дълга').optional().nullable(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Избери ден'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Избери час'),
    duration_min: z.number().int().min(5).max(480),
    audience: z.enum(['all', 'some']),
    invitees: z.array(z.string().uuid()).max(500).default([]),
    record: z.boolean().optional().default(false),
  })
  .refine(v => v.audience === 'all' || v.invitees.length > 0, { message: 'Избери кой да влезе', path: ['invitees'] })

export type ScheduleInput = z.infer<typeof scheduleSchema>

/** A meeting cannot be scheduled in the past (a few minutes of slack for a slow form). */
export function startsTooEarly(startsIso: string, now: number): boolean {
  return new Date(startsIso).getTime() < now - 5 * MIN
}

function whenOf(m: Pick<Meeting, 'starts_at'>, today: string): string {
  return whenText(sofiaDayOf(m.starts_at), sofiaHHMM(m.starts_at), today)
}

export function meetingInvitedText(m: Meeting, by: string | null, today: string): NotificationText {
  return {
    kind: 'meeting_invited',
    title: `Среща ${whenOf(m, today)}: ${m.title}`.slice(0, 300),
    body: [by ? `Кани те ${by}.` : null, `Влиза се от „Срещи“ или от „Задачи“ ${JOIN_EARLY_MIN} минути преди началото.`, m.notes]
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000),
  }
}

/** „Искам помощ“: a meeting that starts now, for HELP_MIN minutes, with the admins. */
export const HELP_MIN = 30

export const helpSchema = z.object({
  note: z.string().trim().max(300, 'Напиши по-кратко').optional().nullable(),
})

export function helpTitle(name: string, store: string | null): string {
  return `Помощ за ${name}${store ? ` (${store})` : ''}`.slice(0, 200)
}

export function meetingHelpText(m: Meeting, name: string): NotificationText {
  return {
    kind: 'meeting_invited',
    title: `${name} иска помощ сега`.slice(0, 300),
    body: [m.notes, 'Влез в срещата от известието или от „Задачи“. Служителят ще сподели екрана си.']
      .filter(Boolean)
      .join(' ')
      .slice(0, 2000),
  }
}

/**
 * Someone who is not an admin may ask for a meeting only with admins (and
 * themselves): „Поискай среща“. Returns an error text, or null when fine.
 */
export function requestError(audience: 'all' | 'some', invitees: string[], adminIds: Set<string>, self: string): string | null {
  if (audience !== 'some') return 'Можеш да поканиш само администратори.'
  const others = invitees.filter(id => id !== self)
  if (others.length === 0) return 'Избери поне един администратор.'
  if (others.some(id => !adminIds.has(id))) return 'Можеш да поканиш само администратори.'
  return null
}

/** Who may cancel: admins, and whoever scheduled it. */
export function canCancel(m: Pick<Meeting, 'created_by'>, who: { id: string; admin: boolean }): boolean {
  return who.admin || m.created_by === who.id
}

export function meetingCancelledText(m: Meeting, today: string): NotificationText {
  return {
    kind: 'meeting_cancelled',
    title: `Отменена среща ${whenOf(m, today)}: ${m.title}`.slice(0, 300),
    body: null,
  }
}

/** Where a person opens „Срещи“: admins and Офис in the admin area, the rest as sellers. */
export function meetingsHref(area: 'admin' | 'seller'): string {
  return area === 'admin' ? '/meetings' : '/my-meetings'
}

/** The area of a users row: Администратор or Офис → admin, everyone else → seller. */
export function meetingsAreaOf(u: { role?: unknown; roles?: unknown }): 'admin' | 'seller' {
  const roles = Array.isArray(u.roles) ? u.roles : []
  return u.role === 'admin' || roles.includes('admin') || roles.includes('office') ? 'admin' : 'seller'
}

/**
 * Cards in „Задачи“ for the meetings a person is invited to: the ones that can be
 * entered now and the ones later today are to do; the next days are coming.
 */
export function meetingTasks(meetings: Meeting[], now: number, today: string, area: 'admin' | 'seller'): Task[] {
  const until = now + TASK_DAYS_AHEAD * 86_400_000
  return meetings
    .filter(m => new Date(m.starts_at).getTime() <= until)
    .map(m => ({ m, state: meetingState(m, now, today) }))
    .filter(x => x.state === 'open' || x.state === 'today' || x.state === 'later')
    .sort((a, b) => a.m.starts_at.localeCompare(b.m.starts_at))
    .map(({ m, state }) => ({
      key: `meeting:${m.id}`,
      tone: state === 'later' ? ('coming' as const) : ('do' as const),
      icon: 'video' as const,
      label: state === 'open' ? 'Среща сега' : 'Среща',
      title: m.title,
      when: whenOf(m, today),
      detail: state === 'open' ? 'Влез сега.' : `Бутонът „Влез“ светва ${JOIN_EARLY_MIN} минути преди началото.`,
      href: `${meetingsHref(area)}?join=${m.id}`,
      cta: state === 'open' ? 'Влез в срещата' : 'Виж срещата',
    }))
}
