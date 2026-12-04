import { createAdminClient } from '@/lib/supabase/admin'
import { sofiaToday } from '@/lib/date-utils'
import { isCeo } from '@/lib/roles'
import type { AppUser } from '@/lib/auth'
import { canCancel, endsAt, meetingState, sofiaDayOf, sofiaHHMM, type Meeting, type MeetingState } from './meetings'
import { whenText } from '@/lib/deliveries/notify-text'
import { adminsOf, getAttendance, listMeetings, listPeople, type Person } from './data'

export type MeetingItem = Meeting & {
  state: MeetingState
  when: string
  /** HH:MM of the planned end. */
  until: string
  /** Admins, and whoever scheduled it. */
  canCancel: boolean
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
  const since = new Date(now - (isAdmin ? 7 : 1) * 86_400_000).toISOString()
  try {
    const [meetings, people] = await Promise.all([
      listMeetings(admin, { userId: user.id, all: isAdmin }, since),
      listPeople(admin),
    ])
    const ceo = isCeo(user)
    const seeAttendance = meetings.filter(m => ceo || m.created_by === user.id).map(m => m.id)
    const attendance = await getAttendance(admin, seeAttendance)
    const items: MeetingItem[] = meetings.map(m => {
      const a = attendance.get(m.id)
      return {
        ...m,
        state: meetingState(m, now, today),
        canCancel: canCancel(m, { id: user.id, admin: isAdmin }),
        when: whenText(sofiaDayOf(m.starts_at), sofiaHHMM(m.starts_at), today),
        until: sofiaHHMM(endsAt(m)),
        attendance: a
          ? { invited: a.invited.map(p => ({ ...p, joined_at: a.joined.get(p.id) ?? null })) }
          : undefined,
      }
    })
    return { area, canSchedule: isAdmin, canRequest: !isAdmin, people: isAdmin ? people : adminsOf(people), items }
  } catch (e) {
    console.error('meetings: page load failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return { area, canSchedule: false, canRequest: false, people: [], items: [], notReady: true }
  }
}

/** Meetings this person is invited to, for „Задачи“ (from an hour back to a week ahead). */
export async function invitedMeetings(admin: any, userId: string): Promise<Meeting[]> {
  return listMeetings(admin, { userId, all: false }, new Date(Date.now() - 10 * 3600_000).toISOString())
}
