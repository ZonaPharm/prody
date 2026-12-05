import { fetchAll } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { addDays, visibleLeaves, type Allowance, type LeaveRow, type Person, type SubstituteLink } from './leave'

/**
 * Reads behind „Отпуски“. The tables are server only (migration
 * 20261214_employee_leave), so everything is read with the service-role client
 * and cut down here: colleagues never get the kind, the note or the reason
 * (visibleLeaves), and only the CEO gets every list of substitutes.
 */

type Db = any

export const LEAVE_COLS =
  'id, user_id, kind, start_date, end_date, note, status, substitute_id, store_id, created_by, created_at, decided_by, decided_at, refuse_reason'

/** How far back the calendar and the lists reach. */
export const LEAVE_PAST_DAYS = 62

/** Active people with their own store, for names, the calendar and the choices. */
export async function getLeavePeople(admin: Db): Promise<Person[]> {
  const rows = await fetchAll<any>(() =>
    admin.from('users')
      .select('id, display_name, email, store_id, roles, is_active, store:stores!users_store_id_fkey(name)')
      .order('display_name')
      .order('id'),
  )
  return rows
    .filter(u => u.is_active !== false)
    .map(u => ({
      id: u.id,
      name: u.display_name || u.email || '—',
      store_id: u.store_id ?? null,
      store: u.store?.name ?? null,
      roles: Array.isArray(u.roles) ? u.roles : [],
    }))
}

/** Leave that ends on or after `since` (every status; cut per viewer afterwards). */
export async function getLeaves(admin: Db, since: string): Promise<LeaveRow[]> {
  return fetchAll<LeaveRow>(() =>
    admin.from('leave_requests').select(LEAVE_COLS).gte('end_date', since).order('start_date').order('id'),
  )
}

export async function getSubstituteLinks(admin: Db, userId?: string): Promise<SubstituteLink[]> {
  return fetchAll<SubstituteLink>(() => {
    let q = admin.from('leave_substitutes').select('user_id, substitute_id, position')
    if (userId) q = q.eq('user_id', userId)
    return q.order('user_id').order('position').order('substitute_id')
  })
}

export async function getAllowances(admin: Db, userId?: string): Promise<Allowance[]> {
  return fetchAll<Allowance>(() => {
    let q = admin.from('leave_allowances').select('user_id, year, days')
    if (userId) q = q.eq('user_id', userId)
    return q.order('user_id').order('year')
  })
}

export type LeaveData = {
  today: string
  people: Person[]
  /** Already cut for the viewer. */
  leaves: LeaveRow[]
  /** All lists for the CEO; the viewer's own list for anyone else. */
  links: SubstituteLink[]
  /** Every live leave, uncut, only to work out who is free (no kind or note in it). */
  busy: LeaveRow[]
  /** Agreed paid leave days: all for the CEO, the viewer's own otherwise. */
  allowances: Allowance[]
}

export async function loadLeave(admin: Db, viewerId: string, ceo: boolean): Promise<LeaveData> {
  const today = sofiaToday()
  // From the start of the year (for the days taken), at least two months back.
  const yearStart = `${today.slice(0, 4)}-01-01`
  const back = addDays(today, -LEAVE_PAST_DAYS)
  const [people, all, links, allowances] = await Promise.all([
    getLeavePeople(admin),
    getLeaves(admin, back < yearStart ? back : yearStart),
    getSubstituteLinks(admin, ceo ? undefined : viewerId),
    getAllowances(admin, ceo ? undefined : viewerId),
  ])
  const busy = all
    .filter(l => l.status === 'pending' || l.status === 'approved')
    .map(l => ({ ...l, kind: null, note: null, refuse_reason: null }))
  return { today, people, leaves: visibleLeaves(all, viewerId, ceo), links, busy, allowances }
}

/** The store a person stands in at today (approved leave with them as substitute), if any. */
export async function coverStoreToday(admin: Db, userId: string): Promise<string | null> {
  const today = sofiaToday()
  const { data, error } = await admin.from('leave_requests')
    .select('store_id')
    .eq('substitute_id', userId)
    .eq('status', 'approved')
    .lte('start_date', today)
    .gte('end_date', today)
    .not('store_id', 'is', null)
    .order('start_date')
    .limit(1)
  if (error) throw error
  return data?.[0]?.store_id ?? null
}

/** What „Задачи“ needs: waiting leave (CEO), leave this person covers, their own recent decisions. */
export async function getLeaveTaskRows(admin: Db, userId: string, ceo: boolean): Promise<{ leaves: LeaveRow[]; people: Person[] }> {
  const today = sofiaToday()
  const reads = [
    admin.from('leave_requests').select(LEAVE_COLS).eq('substitute_id', userId).eq('status', 'approved').gte('end_date', today).limit(50),
    admin.from('leave_requests').select(LEAVE_COLS).eq('user_id', userId).in('status', ['approved', 'refused'])
      .gte('decided_at', new Date(Date.now() - 4 * 86_400_000).toISOString()).limit(20),
    ceo ? admin.from('leave_requests').select(LEAVE_COLS).eq('status', 'pending').order('start_date').limit(200) : null,
  ]
  const results = await Promise.all(reads.map(r => r ?? Promise.resolve({ data: [], error: null })))
  for (const r of results) if (r.error) throw r.error
  const seen = new Set<string>()
  const leaves = results.flatMap(r => (r.data ?? []) as LeaveRow[]).filter(l => !seen.has(l.id) && seen.add(l.id))
  if (leaves.length === 0) return { leaves, people: [] }
  return { leaves, people: await getLeavePeople(admin) }
}
