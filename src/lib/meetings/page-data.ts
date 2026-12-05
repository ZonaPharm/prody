import { createAdminClient } from '@/lib/supabase/admin'
import { sofiaToday } from '@/lib/date-utils'
import { isCeo } from '@/lib/roles'
import type { AppUser } from '@/lib/auth'
import { canCancel, endsAt, meetingState, sofiaDayOf, sofiaHHMM, type Meeting, type MeetingState } from './meetings'
import { whenText } from '@/lib/deliveries/notify-text'
import { adminsOf, getAttendance, listMeetings, listPeople, listRecordings, type Person, type Recording } from './data'
import { recordingsConfig } from './recordings'

export type MeetingItem = Meeting & {
  state: MeetingState
  when: string
  /** HH:MM of the planned end. */
  until: string
  /** Admins, and whoever scheduled it. */
  canCancel: boolean
  /** Recordings ready to watch. */
  recordings: Recording[]
  /** Shown to the CEO and to whoever scheduled it. */
  attendance?: { invited: { id: string; name: string; joined_at: string | null }[] }
}

export type MeetingsPageData = {
  area: 'admin' | 'seller'
  /** Admins: „Насрочи среща“ with anyone. */
  canSchedule: boolean
  /** Everyone else: „Искам помощ сега“ and „Поискай среща“ with admins. */
  canRequest: boolean
  /** Who can be invited: everyone for admins, the admins for the rest. */
  people: Person[]
  items: MeetingItem[]
  /** Recordings of the room that is always open (admins only). */
  commonRecordings: Recording[]
  /** Recordings are set up (RECORDINGS_LINK_SECRET): the „Запиши“ tick and „Гледай“. */
  recordingsOn: boolean
  /** Set when the tables are missing (migration not run yet). */
  notReady?: boolean
}

/**
 * Everything on „Срещи“ for one person. Admins see every meeting of the last 7
 * days and ahead (they run them); everyone else the ones they are invited to,
 * from yesterday on.
 */
export async function loadMeetingsPage(user: AppUser, area: 'admin' | 'seller'): Promise<MeetingsPageData> {
  const admin = createAdminClient()
  const isAdmin = area === 'admin' && user.role === 'admin'
  const now = Date.now()
  const today = sofiaToday()
  // Meetings with a recording stay on the list longer, so it can be watched later.
  const since = new Date(now - (recordingsConfig() ? 60 : isAdmin ? 7 : 1) * 86_400_000).toISOString()
  try {
    const [meetings, people] = await Promise.all([
      listMeetings(admin, { userId: user.id, all: isAdmin }, since),
      listPeople(admin),
    ])
    const ceo = isCeo(user)
    const seeAttendance = meetings.filter(m => ceo || m.created_by === user.id).map(m => m.id)
    const recordingsOn = recordingsConfig() !== null
    const [attendance, recordings] = await Promise.all([
      getAttendance(admin, seeAttendance),
      recordingsOn
        ? listRecordings(admin, meetings.map(m => m.id), isAdmin).catch(e => {
            console.error('meetings: recordings failed:', e instanceof Error ? e.message : JSON.stringify(e))
            return [] as Recording[]
          })
        : Promise.resolve([] as Recording[]),
    ])
    const recent = now - (isAdmin ? 7 : 3) * 86_400_000
    const items: MeetingItem[] = meetings.flatMap(m => {
      const a = attendance.get(m.id)
      const recs = recordings.filter(r => r.meeting_id === m.id)
      // Older past meetings stay on the list only for their recordings.
      if (endsAt(m) < recent && recs.length === 0) return []
      return [{
        ...m,
        state: meetingState(m, now, today),
        canCancel: canCancel(m, { id: user.id, admin: isAdmin }),
        recordings: recs,
        when: whenText(sofiaDayOf(m.starts_at), sofiaHHMM(m.starts_at), today),
        until: sofiaHHMM(endsAt(m)),
        attendance: a
          ? { invited: a.invited.map(p => ({ ...p, joined_at: a.joined.get(p.id) ?? null })) }
          : undefined,
      }]
    })
    return {
      area,
      canSchedule: isAdmin,
      canRequest: !isAdmin,
      people: isAdmin ? people : adminsOf(people),
      items,
      commonRecordings: recordings.filter(r => r.meeting_id === null).reverse(),
      recordingsOn,
    }
  } catch (e) {
    console.error('meetings: page load failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return { area, canSchedule: false, canRequest: false, people: [], items: [], commonRecordings: [], recordingsOn: false, notReady: true }
  }
}

/** Meetings this person is invited to, for „Задачи“ (from an hour back to a week ahead). */
export async function invitedMeetings(admin: any, userId: string): Promise<Meeting[]> {
  return listMeetings(admin, { userId, all: false }, new Date(Date.now() - 10 * 3600_000).toISOString())
}
