/**
 * The seller's „Моите заявки“ list: what is still moving first, the rest folded
 * under „По-стари“.
 *
 * 06.12.2026: since the switch to Доставки/Пратки (20.11) many old requests
 * never got their last step, so in prod Ботев had 96 and Заимов 169 requests
 * still showing „Приета“, „На път“ or „Доставена“ from May to November, and the
 * dot on Заявки (status „Доставена“) never went away. Nothing in the database
 * changes here: a request with no movement for STALE_DAYS only moves down the
 * list and stops counting on the dot.
 */

/** Days without any movement after which a request counts as old. */
export const STALE_DAYS = 14

/** Finished one way or another: never „open“, however recent. */
const CLOSED = new Set(['confirmed', 'rejected', 'fulfilled', 'partial'])

export interface RequestDates {
  status: string
  created_at: string
  accepted_at?: string | null
  in_transit_at?: string | null
  delivered_at?: string | null
}

/** The time of the request's latest step (created, accepted, on the way, delivered). */
export function lastActivity(r: RequestDates): number {
  return Math.max(
    ...[r.created_at, r.accepted_at, r.in_transit_at, r.delivered_at]
      .filter((d): d is string => !!d)
      .map(d => new Date(d).getTime())
      .filter(t => !Number.isNaN(t)),
    0,
  )
}

/** The moment before which a request with no movement is old (ISO, for a database filter). */
export function staleCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - STALE_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/** Splits the list, keeping its order: still moving, and finished or quiet for STALE_DAYS. */
export function splitMyRequests<T extends RequestDates>(list: T[], now: Date = new Date()): { open: T[]; older: T[] } {
  const cutoff = new Date(staleCutoff(now)).getTime()
  const open: T[] = []
  const older: T[] = []
  for (const r of list) {
    if (!CLOSED.has(r.status) && lastActivity(r) >= cutoff) open.push(r)
    else older.push(r)
  }
  return { open, older }
}

/**
 * The tab the admin „Заявки“ page opens on: where there is something to do.
 * It used to open on „Чакащи“ even when that was empty and everything sat in
 * „В процес“.
 */
export function adminStartTab(pending: number, openInProgress: number): 'pending' | 'in_progress' {
  if (pending > 0) return 'pending'
  return openInProgress > 0 ? 'in_progress' : 'pending'
}
