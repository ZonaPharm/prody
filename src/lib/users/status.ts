/**
 * Настройки → Потребители: is a person active, and when did they last sign in.
 *
 * The last sign-in lives only in Supabase Auth (auth.users.last_sign_in_at).
 * The screen used to read it from public.users, where no such field is ever
 * filled, so everybody showed as „Поканен“, even people who sell every day.
 */

export type UserStatus = 'inactive' | 'active' | 'invited'

export function userStatus(row: { is_active?: boolean | null; last_sign_in_at?: string | null }): UserStatus {
  if (row.is_active === false) return 'inactive'
  return row.last_sign_in_at ? 'active' : 'invited'
}

export const STATUS_LABEL: Record<UserStatus, string> = {
  inactive: 'Деактивиран',
  active: 'Активен',
  invited: 'Не е влизал',
}

type AuthUser = { id: string; last_sign_in_at?: string | null }

/** Adds the last sign-in from Supabase Auth to each users row (by id). */
export function withLastSignIn<T extends { id: string }>(rows: T[], authUsers: AuthUser[]): (T & { last_sign_in_at: string | null })[] {
  const byId = new Map(authUsers.map(u => [u.id, u.last_sign_in_at ?? null]))
  return rows.map(r => ({ ...r, last_sign_in_at: byId.get(r.id) ?? null }))
}

/** Every account in Supabase Auth, page by page (one page holds at most 1000). */
export async function listAuthUsers(admin: {
  auth: { admin: { listUsers: (p: { page: number; perPage: number }) => Promise<{ data: { users: AuthUser[] } | null; error: unknown }> } }
}): Promise<AuthUser[]> {
  const all: AuthUser[] = []
  const perPage = 1000
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage })
    if (error || !data) break
    all.push(...data.users)
    if (data.users.length < perPage) break
  }
  return all
}

const MONTHS = ['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек']

/** „влизал днес“, „влизал вчера“, „влизал 2 дек.“ (Sofia time). */
export function lastSignInText(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return 'още не е влизал'
  const day = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
  const then = new Date(iso)
  const today = day(now)
  const yesterday = day(new Date(now.getTime() - 86400000))
  if (day(then) === today) return 'влизал днес'
  if (day(then) === yesterday) return 'влизал вчера'
  const [y, mo, d] = day(then).split('-')
  const text = `${Number(d)} ${MONTHS[Number(mo) - 1]}${y === today.slice(0, 4) ? '' : ` ${y}`}`
  return `влизал ${text}`
}

/** Supabase Auth refusing a new e-mail, in Bulgarian. */
export function authEmailError(message: string | undefined): string {
  const m = (message || '').toLowerCase()
  if (m.includes('already') && (m.includes('registered') || m.includes('exists'))) return 'Този имейл вече се ползва от друг потребител'
  if (m.includes('invalid') && m.includes('email')) return 'Имейлът не е верен'
  if (m.includes('password') && m.includes('at least')) return 'Паролата е твърде кратка'
  if (m.includes('password') && m.includes('different')) return 'Новата парола е същата като старата'
  if (m.includes('weak') || m.includes('pwned')) return 'Паролата е твърде лесна: генерирайте нова'
  return message || 'Входът не се промени'
}
