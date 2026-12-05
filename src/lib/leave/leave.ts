/**
 * Отпуски (Владимир, 2026-12-04): employees ask for leave, the CEO approves it
 * with one tap and chooses who stands in, everybody sees who is off when.
 * Leave is refused when nobody from the person's list of substitutes is free
 * (his choice „Списък заместници“). Migration 20261213_employee_leave checks the
 * same rules in the database; these pure functions show them on the screen
 * before anyone presses a button.
 *
 * A person is busy on a day when they are on leave (waiting or approved) or
 * already stand in for someone (waiting or approved). An empty list of
 * substitutes means the person needs nobody (the check is off for them).
 */

export const LEAVE_KINDS = ['paid', 'unpaid', 'sick'] as const
export type LeaveKind = (typeof LEAVE_KINDS)[number]
export type LeaveStatus = 'pending' | 'approved' | 'refused' | 'cancelled'

export const KIND_LABEL: Record<LeaveKind, string> = {
  paid: 'Платен отпуск',
  unpaid: 'Неплатен отпуск',
  sick: 'Болничен',
}

export const KIND_HINT: Record<LeaveKind, string> = {
  paid: 'Годишният платен отпуск.',
  unpaid: 'Отпуск без заплата.',
  sick: 'Може и за минали дни. Влиза и без заместник, CEO ще намери кой да ви замести.',
}

export const STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: 'Чака одобрение',
  approved: 'Одобрена',
  refused: 'Отказана',
  cancelled: 'Отменена',
}

export type LeaveRow = {
  id: string
  user_id: string
  /** null when the viewer may not see it (a colleague's sick leave is private). */
  kind: LeaveKind | null
  start_date: string
  end_date: string
  note: string | null
  status: LeaveStatus
  substitute_id: string | null
  store_id: string | null
  created_by: string | null
  created_at: string
  decided_by: string | null
  decided_at: string | null
  refuse_reason: string | null
}

export type Person = {
  id: string
  name: string
  store_id: string | null
  store: string | null
  roles: string[]
}

export type SubstituteLink = { user_id: string; substitute_id: string; position: number }

// ---------------------------------------------------------------------------
// Dates (YYYY-MM-DD, no time zone: a leave is whole days in Bulgaria)
// ---------------------------------------------------------------------------

function utc(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

function ymdOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

export function addDays(ymd: string, n: number): string {
  return ymdOf(utc(ymd) + n * 86_400_000)
}

/** Days from start to end, both counted. */
export function dayCount(start: string, end: string): number {
  return Math.round((utc(end) - utc(start)) / 86_400_000) + 1
}

export function daysWord(n: number): string {
  return n === 1 ? '1 ден' : `${n} дни`
}

export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && aEnd >= bStart
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(ymd: string): number {
  return (new Date(utc(ymd)).getUTCDay() + 6) % 7
}

const WEEKDAY_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд']
export function weekdayShort(ymd: string): string {
  return WEEKDAY_SHORT[weekday(ymd)]
}

const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември']

/** "декември 2026" for "2026-12". */
export function monthTitle(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS[m - 1]} ${y}`
}

export function monthOf(ymd: string): string {
  return ymd.slice(0, 7)
}

export function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

/** Every day of a month, "2026-12" → ["2026-12-01", …, "2026-12-31"]. */
export function monthDays(ym: string): string[] {
  const first = `${ym}-01`
  const out: string[] = []
  for (let d = first; monthOf(d) === ym; d = addDays(d, 1)) out.push(d)
  return out
}

function dm(ymd: string): string {
  return `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}`
}

/**
 * Short and plain: "12.12", "12–14.12", "28.12–03.01"; the year is added when the
 * leave is not in the current year or crosses into the next.
 */
export function rangeText(start: string, end: string, today?: string): string {
  const year = today?.slice(0, 4)
  const crossYear = start.slice(0, 4) !== end.slice(0, 4)
  const otherYear = !!year && start.slice(0, 4) !== year
  const y = (d: string) => (crossYear || otherYear ? `.${d.slice(0, 4)}` : '')
  if (start === end) return `${dm(start)}${y(start)}`
  if (!crossYear && monthOf(start) === monthOf(end)) return `${start.slice(8, 10)}–${dm(end)}${y(end)}`
  return `${dm(start)}${y(start)}–${dm(end)}${y(end)}`
}

// ---------------------------------------------------------------------------
// Who is free
// ---------------------------------------------------------------------------

export const isLive = (l: Pick<LeaveRow, 'status'>) => l.status === 'pending' || l.status === 'approved'

export type BusyReason =
  | { kind: 'off'; leave: LeaveRow }
  | { kind: 'covering'; leave: LeaveRow }

/** Why this person cannot stand in during [start, end], or null when free. */
export function busyReason(personId: string, start: string, end: string, leaves: LeaveRow[], ignoreId?: string | null): BusyReason | null {
  for (const l of leaves) {
    if (!isLive(l) || l.id === ignoreId || !overlaps(l.start_date, l.end_date, start, end)) continue
    if (l.user_id === personId) return { kind: 'off', leave: l }
    if (l.substitute_id === personId) return { kind: 'covering', leave: l }
  }
  return null
}

/** The person's substitutes in the CEO's order (only active people). */
export function substitutesOf(userId: string, links: SubstituteLink[], people: Person[]): Person[] {
  const byId = new Map(people.map(p => [p.id, p]))
  return links
    .filter(l => l.user_id === userId)
    .sort((a, b) => a.position - b.position)
    .map(l => byId.get(l.substitute_id))
    .filter((p): p is Person => !!p)
}

export type SubstituteState = { person: Person; busy: BusyReason | null }

export type LeaveCheck = {
  /** The person has a list (else no check). */
  needed: boolean
  /** Each substitute in order, free or why not. */
  states: SubstituteState[]
  /** Who would stand in: the first free one. */
  pick: Person | null
  /** May the person send it: free substitute, no list, or a sick leave. */
  allowed: boolean
  /** The person's own leave already covers one of these days. */
  ownOverlap: LeaveRow | null
}

export function leaveCheck(args: {
  userId: string
  start: string
  end: string
  kind: LeaveKind
  leaves: LeaveRow[]
  links: SubstituteLink[]
  people: Person[]
  ignoreId?: string | null
}): LeaveCheck {
  const { userId, start, end, kind, leaves, links, people, ignoreId } = args
  const list = substitutesOf(userId, links, people)
  const states = list.map(person => ({ person, busy: busyReason(person.id, start, end, leaves, ignoreId) }))
  const pick = states.find(s => !s.busy)?.person ?? null
  const ownOverlap = leaves.find(l => isLive(l) && l.id !== ignoreId && l.user_id === userId && overlaps(l.start_date, l.end_date, start, end)) ?? null
  const needed = list.length > 0
  return { needed, states, pick, ownOverlap, allowed: !ownOverlap && (!needed || !!pick || kind === 'sick') }
}

/** "Иван е в отпуск 12–14.12", "Мария замества Петър 10–20.12". */
export function busyText(b: BusyReason, name: (id: string | null) => string, today?: string): string {
  const when = rangeText(b.leave.start_date, b.leave.end_date, today)
  return b.kind === 'off'
    ? `в отпуск ${when}${b.leave.status === 'pending' ? ' (чака одобрение)' : ''}`
    : `замества ${name(b.leave.user_id)} ${when}`
}

/**
 * Who the CEO can choose when approving: the person's list first (free ones
 * first), then everybody else who is free, by store and name. Busy people are
 * listed last with the reason, and cannot be chosen.
 */
export function substituteOptions(leave: LeaveRow, leaves: LeaveRow[], links: SubstituteLink[], people: Person[]): SubstituteState[] {
  const list = substitutesOf(leave.user_id, links, people)
  const inList = new Set(list.map(p => p.id))
  const others = people
    .filter(p => p.id !== leave.user_id && !inList.has(p.id))
    .sort((a, b) => (a.store_id === leave.store_id ? 0 : 1) - (b.store_id === leave.store_id ? 0 : 1)
      || (a.store ?? 'яяя').localeCompare(b.store ?? 'яяя', 'bg') || a.name.localeCompare(b.name, 'bg'))
  const state = (person: Person) => ({ person, busy: busyReason(person.id, leave.start_date, leave.end_date, leaves, leave.id) })
  const all = [...list.map(state), ...others.map(state)]
  return [...all.filter(s => !s.busy), ...all.filter(s => s.busy)]
}

// ---------------------------------------------------------------------------
// What a colleague sees
// ---------------------------------------------------------------------------

/**
 * Colleagues see who is off and when, and who stands in; not the kind (a sick
 * leave stays private), the note or the reason of a refusal. The person sees
 * all of their own; the CEO sees everything. Refused and cancelled leave of
 * others is not shown at all.
 */
export function visibleLeaves(leaves: LeaveRow[], viewerId: string, ceo: boolean): LeaveRow[] {
  if (ceo) return leaves
  return leaves
    .filter(l => l.user_id === viewerId || isLive(l))
    .map(l => (l.user_id === viewerId ? l : { ...l, kind: null, note: null, refuse_reason: null }))
}

/** Who is off on a day (waiting or approved), for the calendar. */
export function offOn(day: string, leaves: LeaveRow[]): LeaveRow[] {
  return leaves.filter(l => isLive(l) && l.start_date <= day && l.end_date >= day)
}

// ---------------------------------------------------------------------------
// Working days and the leave balance (Владимир, 2026-12-04: „да им брои дни
// оставащи, взети; CEO да вижда кой колко му остава и колко е заложено“)
// ---------------------------------------------------------------------------

/** Orthodox Easter Sunday (Gregorian date), valid 1900–2099. */
export function orthodoxEaster(year: number): string {
  const a = year % 4
  const b = year % 7
  const c = year % 19
  const d = (19 * c + 15) % 30
  const e = (2 * a + 4 * b - d + 34) % 7
  const month = Math.floor((d + e + 114) / 31)
  const day = ((d + e + 114) % 31) + 1
  const julian = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return addDays(julian, 13)
}

const FIXED_HOLIDAYS = ['01-01', '03-03', '05-01', '05-06', '05-24', '09-06', '09-22', '12-24', '12-25', '12-26']
const holidayCache = new Map<number, Set<string>>()

/**
 * Official days off in Bulgaria (Кодекс на труда, чл. 154): the fixed holidays,
 * Good Friday to Easter Monday, and for a fixed holiday on a Saturday or Sunday
 * the next working day(s) after it.
 */
export function bgHolidays(year: number): Set<string> {
  const hit = holidayCache.get(year)
  if (hit) return hit
  const easter = orthodoxEaster(year)
  const days = new Set<string>([addDays(easter, -2), addDays(easter, -1), easter, addDays(easter, 1)])
  const fixed = FIXED_HOLIDAYS.map(md => `${year}-${md}`)
  for (const d of fixed) days.add(d)
  for (const d of fixed) {
    if (weekday(d) < 5) continue
    let next = addDays(d, 1)
    while (weekday(next) >= 5 || days.has(next)) next = addDays(next, 1)
    days.add(next)
  }
  holidayCache.set(year, days)
  return days
}

export function isWorkDay(ymd: string): boolean {
  return weekday(ymd) < 5 && !bgHolidays(Number(ymd.slice(0, 4))).has(ymd)
}

/** Working days in [start, end], only those in `year` when given. */
export function workDays(start: string, end: string, year?: number): number {
  let n = 0
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (year !== undefined && Number(d.slice(0, 4)) !== year) continue
    if (isWorkDay(d)) n++
  }
  return n
}

export type Allowance = { user_id: string; year: number; days: number }

export type Balance = {
  year: number
  /** Agreed paid leave days for the year (the CEO enters it); null = not set. */
  allowance: number | null
  /** Approved paid leave already used: working days in that year up to today. */
  taken: number
  /** Approved paid leave still ahead (after today). */
  upcoming: number
  /** Waiting for approval. */
  pending: number
  /** allowance − taken − upcoming − pending; null without an allowance. */
  left: number | null
}

/**
 * Only „Платен отпуск“ counts; sick and unpaid leave do not take from the days.
 * An approved leave counts as taken up to today and as upcoming after it.
 */
export function leaveBalance(userId: string, year: number, leaves: LeaveRow[], allowances: Allowance[], today: string): Balance {
  let taken = 0
  let upcoming = 0
  let pending = 0
  for (const l of leaves) {
    if (l.user_id !== userId || l.kind !== 'paid') continue
    if (l.start_date.slice(0, 4) > String(year) || l.end_date.slice(0, 4) < String(year)) continue
    if (l.status === 'pending') pending += workDays(l.start_date, l.end_date, year)
    if (l.status !== 'approved') continue
    if (l.start_date <= today) taken += workDays(l.start_date, l.end_date < today ? l.end_date : today, year)
    if (l.end_date > today) {
      const from = l.start_date > today ? l.start_date : addDays(today, 1)
      upcoming += workDays(from, l.end_date, year)
    }
  }
  const allowance = allowances.find(a => a.user_id === userId && a.year === year)?.days ?? null
  return { year, allowance, taken, upcoming, pending, left: allowance === null ? null : allowance - taken - upcoming - pending }
}

// ---------------------------------------------------------------------------
// The date picker: which days can be chosen
// ---------------------------------------------------------------------------

export type PickState = 'ok' | 'past' | 'own' | 'nobody'

/**
 * Can this day start a leave (or, with `start`, end one)? 'nobody' = no one from
 * the list is free for the whole [start, day]; a sick leave and the CEO are
 * never stopped by it (they see it marked). Past days only for a sick leave or
 * the CEO; the person's own leave is never free.
 */
export function pickState(args: {
  day: string
  start?: string | null
  today: string
  userId: string
  kind: LeaveKind
  ceo: boolean
  leaves: LeaveRow[]
  links: SubstituteLink[]
  people: Person[]
}): PickState {
  const { day, start, today, userId, kind, ceo, leaves, links, people } = args
  const from = start && start <= day ? start : day
  if (from < today && kind !== 'sick' && !ceo) return 'past'
  const c = leaveCheck({ userId, start: from, end: day, kind: 'paid', leaves, links, people })
  if (c.ownOverlap) return 'own'
  if (c.needed && !c.pick) return 'nobody'
  return 'ok'
}

/** May the day be clicked: 'nobody' blocks only a paid/unpaid leave asked by the person. */
export function pickable(state: PickState, kind: LeaveKind, ceo: boolean): boolean {
  if (state === 'past' || state === 'own') return false
  if (state === 'nobody') return kind === 'sick' || ceo
  return true
}
