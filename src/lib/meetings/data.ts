import { fetchAll, fetchByIds } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { HELP_MIN, helpTitle, meetingCancelledText, meetingHelpText, meetingInvitedText, meetingsAreaOf, meetingsHref, newRoomName, type Meeting } from './meetings'

/**
 * Reads and writes of „Срещи“ (migration 20261212_meetings). The tables are for
 * the server only, so everything goes through the service-role client and is
 * filtered here to what the person may see.
 */

type Db = any

const BASE = 'id, title, notes, starts_at, duration_min, room, audience, created_by, cancelled_at, creator:users!meetings_created_by_fkey(display_name)'
// `record` comes with migration 20261213_meeting_recordings.
const SELECT = `${BASE}, record`

function toMeeting(r: any): Meeting {
  return {
    id: r.id,
    title: r.title,
    notes: r.notes ?? null,
    starts_at: r.starts_at,
    duration_min: r.duration_min,
    room: r.room,
    audience: r.audience,
    created_by: r.created_by,
    creator_name: r.creator?.display_name ?? null,
    cancelled_at: r.cancelled_at ?? null,
    record: r.record === true,
  }
}

/** Meetings from `sinceIso` on: all of them for admins, else only where invited. */
export async function listMeetings(admin: Db, who: { userId: string; all: boolean }, sinceIso: string): Promise<Meeting[]> {
  if (who.all) {
    const rows = await fetchAll<any>(() =>
      admin.from('meetings').select(SELECT).gte('starts_at', sinceIso).order('starts_at').order('id'))
    return rows.map(toMeeting)
  }
  const rows = await fetchAll<any>(() =>
    admin
      .from('meetings')
      .select(`${SELECT}, inv:meeting_invitees!inner(user_id)`)
      .eq('inv.user_id', who.userId)
      .gte('starts_at', sinceIso)
      .order('starts_at')
      .order('id'))
  return rows.map(toMeeting)
}

export async function getMeeting(admin: Db, id: string): Promise<Meeting | null> {
  const { data, error } = await admin.from('meetings').select(SELECT).eq('id', id).maybeSingle()
  if (error) throw error
  return data ? toMeeting(data) : null
}

export async function isInvited(admin: Db, meetingId: string, userId: string): Promise<boolean> {
  const { data, error } = await admin
    .from('meeting_invitees')
    .select('user_id')
    .eq('meeting_id', meetingId)
    .eq('user_id', userId)
    .maybeSingle()
  if (error) throw error
  return !!data
}

export type Person = { id: string; name: string; store: string | null; roles: string[] }

/** Everyone who can be invited: active accounts, with their store. */
export async function listPeople(admin: Db): Promise<Person[]> {
  const rows = await fetchAll<any>(() =>
    admin
      .from('users')
      .select('id, display_name, email, roles, role, is_active, store:stores!users_store_id_fkey(name)')
      .order('display_name')
      .order('id'))
  return rows
    .filter(u => u.is_active !== false)
    .map(u => ({
      id: u.id,
      name: u.display_name || u.email || '—',
      store: u.store?.name ?? null,
      roles: Array.isArray(u.roles) && u.roles.length ? u.roles : [u.role].filter(Boolean),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'bg'))
}

export function adminsOf(people: Person[]): Person[] {
  return people.filter(p => p.roles.includes('admin'))
}

export type Attendance = { invited: { id: string; name: string }[]; joined: Map<string, string> }

/** Who is invited to these meetings and when each first pressed „Влез“. */
export async function getAttendance(admin: Db, meetingIds: string[]): Promise<Map<string, Attendance>> {
  const out = new Map<string, Attendance>()
  if (meetingIds.length === 0) return out
  for (const id of meetingIds) out.set(id, { invited: [], joined: new Map() })
  const [inv, joins] = await Promise.all([
    fetchByIds<any>(ids => admin.from('meeting_invitees')
      .select('meeting_id, user_id, user:users!meeting_invitees_user_id_fkey(display_name)').in('meeting_id', ids), meetingIds),
    fetchByIds<any>(ids => admin.from('meeting_joins')
      .select('meeting_id, user_id, joined_at').in('meeting_id', ids).order('joined_at'), meetingIds),
  ])
  for (const r of inv) out.get(r.meeting_id)?.invited.push({ id: r.user_id, name: r.user?.display_name ?? '—' })
  for (const r of joins) {
    const a = out.get(r.meeting_id)
    if (a && !a.joined.has(r.user_id)) a.joined.set(r.user_id, r.joined_at)
  }
  for (const a of out.values()) a.invited.sort((x, y) => x.name.localeCompare(y.name, 'bg'))
  return out
}

/** One press of „Влез“. Best effort: a failure never keeps anyone out. */
export async function recordJoin(admin: Db, meetingId: string | null, room: string, userId: string): Promise<void> {
  try {
    const { error } = await admin.from('meeting_joins').insert({ meeting_id: meetingId, room, user_id: userId })
    if (error) throw error
  } catch (e) {
    console.error('meetings: join not recorded:', e instanceof Error ? e.message : JSON.stringify(e))
  }
}

async function notify(admin: Db, meeting: Meeting, userIds: string[], text: { kind: string; title: string; body: string | null }, query = `join=${meeting.id}`) {
  if (userIds.length === 0) return
  try {
    const people = await fetchByIds<any>(ids => admin.from('users').select('id, role, roles, is_active').in('id', ids), userIds)
    const rows = people
      .filter(u => u.is_active !== false)
      .map(u => ({
        user_id: u.id,
        kind: text.kind,
        title: text.title,
        body: text.body,
        link: `${meetingsHref(meetingsAreaOf(u))}?${query}`,
        meeting_id: meeting.id,
      }))
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await admin.from('notifications').insert(rows.slice(i, i + 200))
      if (error) throw error
    }
  } catch (e) {
    console.error(`meetings: notify ${text.kind} failed:`, e instanceof Error ? e.message : JSON.stringify(e))
  }
}

/**
 * Makes the meeting and its invitees, then tells them (best effort). The one who
 * schedules it is always invited too. With audience 'all', everyone active now.
 */
export async function createMeeting(
  admin: Db,
  input: { title: string; notes: string | null; starts_at: string; duration_min: number; audience: 'all' | 'some'; invitees: string[]; record?: boolean },
  creator: { id: string; name: string | null },
  opts: { help?: boolean } = {},
): Promise<Meeting> {
  const people = await listPeople(admin)
  const active = new Set(people.map(p => p.id))
  const chosen = input.audience === 'all' ? [...active] : input.invitees.filter(id => active.has(id))
  const invitees = [...new Set([...chosen, creator.id])]

  const { data, error } = await admin
    .from('meetings')
    .insert({
      title: input.title,
      notes: input.notes || null,
      starts_at: input.starts_at,
      duration_min: input.duration_min,
      room: opts.help ? newRoomName().replace('prody-', 'prody-help-') : newRoomName(),
      audience: input.audience,
      created_by: creator.id,
      ...(input.record ? { record: true } : {}),
    })
    .select(SELECT)
    .single()
  if (error) throw error
  const meeting = toMeeting(data)

  for (let i = 0; i < invitees.length; i += 200) {
    const { error: e } = await admin
      .from('meeting_invitees')
      .insert(invitees.slice(i, i + 200).map(user_id => ({ meeting_id: meeting.id, user_id })))
    if (e) {
      // Without its invitees the meeting would be seen by nobody: take it back.
      await admin.from('meetings').delete().eq('id', meeting.id)
      throw e
    }
  }

  await notify(admin, meeting, invitees.filter(id => id !== creator.id),
    opts.help ? meetingHelpText(meeting, creator.name || '—') : meetingInvitedText(meeting, creator.name, sofiaToday()))
  return meeting
}

/**
 * „Искам помощ сега“: a meeting from now on with every active admin. A second
 * press within the half hour gives the same meeting, not a new one.
 */
export async function requestHelp(
  admin: Db,
  me: { id: string; name: string; store: string | null },
  note: string | null,
): Promise<Meeting> {
  const since = new Date(Date.now() - HELP_MIN * 60_000).toISOString()
  const { data: open, error } = await admin
    .from('meetings')
    .select(SELECT)
    .eq('created_by', me.id)
    .like('room', 'prody-help-%')
    .is('cancelled_at', null)
    .gte('starts_at', since)
    .order('starts_at', { ascending: false })
    .limit(1)
  if (error) throw error
  if (open && open.length) return toMeeting(open[0])

  const admins = adminsOf(await listPeople(admin)).map(p => p.id)
  return createMeeting(
    admin,
    {
      title: helpTitle(me.name, me.store),
      notes: note,
      starts_at: new Date().toISOString(),
      duration_min: HELP_MIN,
      audience: 'some',
      invitees: admins,
    },
    { id: me.id, name: me.name },
    { help: true },
  )
}

/** Cancels the meeting (it stays in the list as „Отменена“) and tells the invited. */
export async function cancelMeeting(admin: Db, meeting: Meeting, by: string): Promise<void> {
  const { error } = await admin
    .from('meetings')
    .update({ cancelled_at: new Date().toISOString(), cancelled_by: by })
    .eq('id', meeting.id)
    .is('cancelled_at', null)
  if (error) throw error
  const { data: inv } = await admin.from('meeting_invitees').select('user_id').eq('meeting_id', meeting.id)
  await notify(admin, meeting, (inv ?? []).map((r: any) => r.user_id).filter((id: string) => id !== by), meetingCancelledText(meeting, sofiaToday()))
}

// ---------------------------------------------------------------------------
// Записи (migration 20261213_meeting_recordings)
// ---------------------------------------------------------------------------

export type Recording = {
  id: string
  meeting_id: string | null
  room: string
  file_path: string
  size_bytes: number | null
  created_at: string
}

const REC_SELECT = 'id, meeting_id, room, file_path, size_bytes, created_at'

/** Recordings of these meetings (and, for admins, of the room that is always open). */
export async function listRecordings(admin: Db, meetingIds: string[], withCommon: boolean): Promise<Recording[]> {
  const [byMeeting, common] = await Promise.all([
    meetingIds.length
      ? fetchByIds<any>(ids => admin.from('meeting_recordings').select(REC_SELECT).in('meeting_id', ids).is('deleted_at', null), meetingIds)
      : Promise.resolve([]),
    withCommon
      ? admin.from('meeting_recordings').select(REC_SELECT).is('meeting_id', null).is('deleted_at', null)
          .order('created_at', { ascending: false }).limit(50)
          .then((r: any) => { if (r.error) throw r.error; return r.data ?? [] })
      : Promise.resolve([]),
  ])
  return [...byMeeting, ...common].sort((a: Recording, b: Recording) => a.created_at.localeCompare(b.created_at))
}

export async function getRecording(admin: Db, id: string): Promise<Recording | null> {
  const { data, error } = await admin.from('meeting_recordings').select(REC_SELECT).eq('id', id).is('deleted_at', null).maybeSingle()
  if (error) throw error
  return data ?? null
}

/**
 * The server says a recording is ready: keep it, tie it to the meeting of the
 * room (none for the room that is always open) and tell the invited. The same
 * file twice is kept once.
 */
export async function saveRecording(
  admin: Db,
  input: { room: string; path: string; size: number | null },
  readyText: (title: string) => { kind: string; title: string; body: string | null },
): Promise<{ id: string; meeting: Meeting | null; duplicate: boolean }> {
  const { data: found, error: e1 } = await admin.from('meetings').select(SELECT).eq('room', input.room).maybeSingle()
  if (e1) throw e1
  const meeting = found ? toMeeting(found) : null

  // The server may send the same file again: one row per path.
  const again = async () => {
    const { data: existing } = await admin.from('meeting_recordings').select('id').eq('file_path', input.path).maybeSingle()
    return existing ? { id: existing.id as string, meeting, duplicate: true } : null
  }
  const before = await again()
  if (before) return before

  const { data, error } = await admin
    .from('meeting_recordings')
    .insert({ meeting_id: meeting?.id ?? null, room: input.room, file_path: input.path, size_bytes: input.size })
    .select('id')
    .single()
  if (error) {
    // Two calls at the same moment: the other one saved it.
    const raced = error.code === '23505' ? await again() : null
    if (raced) return raced
    throw error
  }

  if (meeting) {
    const { data: inv } = await admin.from('meeting_invitees').select('user_id').eq('meeting_id', meeting.id)
    await notify(admin, meeting, (inv ?? []).map((r: any) => r.user_id), readyText(meeting.title), `rec=${data.id}`)
  }
  return { id: data.id, meeting, duplicate: false }
}

export async function hideRecording(admin: Db, id: string, by: string): Promise<void> {
  const { error } = await admin
    .from('meeting_recordings')
    .update({ deleted_at: new Date().toISOString(), deleted_by: by })
    .eq('id', id)
    .is('deleted_at', null)
  if (error) throw error
}
