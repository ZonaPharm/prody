import { deliveriesActive, deliveriesEnabledFor, type FeatureEnv } from './deliveries/feature'

/**
 * Roles of a person (decision 2026-11-12: one account can hold several roles,
 * e.g. Офис + Шофьор). What a person may see and do is the union of their roles.
 *
 * `users.roles` (text[]) is the truth. The old single `users.role` column
 * ('admin' | 'seller') is kept in step by a database trigger, so every existing
 * check on `role === 'admin'` and every RLS policy that reads it still works:
 * role = 'admin' when the roles hold 'admin', 'seller' otherwise.
 */

export const ROLES = ['ceo', 'admin', 'office', 'seller', 'driver', 'accountant'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABEL: Record<Role, string> = {
  ceo: 'CEO',
  admin: 'Администратор',
  office: 'Офис',
  seller: 'Продавач',
  driver: 'Шофьор',
  accountant: 'Счетоводител',
}

/** One line under each tick in Настройки → Потребители. */
export const ROLE_HINT: Record<Role, string> = {
  ceo: 'Ръководство: вижда всичко като администратор и развитието в детайли (печалба, марж). Дава се само от CEO.',
  admin: 'Всичко: продажби, отчети, каталог, настройки; въвежда, приема и разпределя доставките.',
  office: 'Етикетира, опакова и праща курсовете. Не вижда продажби и не приема доставки.',
  seller: 'Продава в избран магазин (може и Офис), прави заявки, приема пратките.',
  driver: 'Излиза най-отгоре в „Кой кара“ и вижда своите курсове в „Задачи“. Иначе всеки може да кара.',
  accountant: 'Само гледа продажбите и отчетите, без да променя.',
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value)
}

/**
 * The roles of a users row. Before the migration (or for a row it has not
 * touched) there is only the old `role`, which becomes a one-role list.
 */
export function rolesOf(profile: { roles?: unknown; role?: unknown } | null | undefined): Role[] {
  if (!profile) return []
  const list = Array.isArray(profile.roles) ? profile.roles.filter(isRole) : []
  if (list.length > 0) return sortRoles(list)
  return isRole(profile.role) ? [profile.role] : []
}

export function hasRole(profile: { roles?: unknown; role?: unknown } | null | undefined, role: Role): boolean {
  return rolesOf(profile).includes(role)
}

/** The legacy single role the database keeps in step (see the trigger). */
export function legacyRole(roles: readonly Role[]): 'admin' | 'seller' {
  return roles.includes('admin') ? 'admin' : 'seller'
}

/** Unique, in the order of ROLES, so the same set always looks the same. */
export function sortRoles(roles: readonly Role[]): Role[] {
  return ROLES.filter(r => roles.includes(r))
}

export function rolesText(roles: readonly Role[]): string {
  return sortRoles(roles).map(r => ROLE_LABEL[r]).join(', ')
}

/**
 * Only a seller belongs to a store (Владимир, 2026-11-12: anybody can also be a
 * seller, in any store, Офис included). Офис prepares the goods and does not sell
 * or see sales unless Продавач is ticked too.
 */
export function needsStore(roles: readonly Role[]): boolean {
  return roles.includes('seller')
}

export type RolesInput = { roles: unknown; store_id?: unknown }
export type RolesCheck =
  | { ok: true; roles: Role[]; store_id: string | null }
  | { ok: false; error: string }

/**
 * Checks the roles and the store an admin picked for a person.
 * - at least one known role;
 * - Продавач needs a store (any store, Офис included);
 * - without Продавач nobody keeps a store.
 */
export function checkRoles(input: RolesInput): RolesCheck {
  if (!Array.isArray(input.roles)) return { ok: false, error: 'Изберете поне една роля' }
  if (input.roles.some(r => !isRole(r))) return { ok: false, error: 'Непозната роля' }
  // CEO stands above Администратор and holds it too (the legacy role, every
  // admin check and RLS policy then work for a CEO unchanged).
  const ticked = input.roles as Role[]
  const roles = sortRoles(ticked.includes('ceo') ? [...ticked, 'admin'] : ticked)
  if (roles.length === 0) return { ok: false, error: 'Изберете поне една роля' }

  const picked = typeof input.store_id === 'string' && input.store_id.trim() ? input.store_id.trim() : null
  if (needsStore(roles)) {
    if (!picked) return { ok: false, error: 'Изберете магазин за продавача' }
    return { ok: true, roles, store_id: picked }
  }
  return { ok: true, roles, store_id: null }
}

/**
 * May this users row sign for a trip as the driver? Any active account
 * (Владимир, 2026-11-12: „всеки може да кара пратки“). The Шофьор role only
 * puts the person first in the list and gives them the driver's „Задачи“.
 */
export function mayDrive(row: { is_active?: unknown } | null | undefined): boolean {
  return !!row && row.is_active !== false
}

/** Driver list order: people with the Шофьор role first, then by name. */
export function driverSort<T extends { name: string; driver: boolean }>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(b.driver) - Number(a.driver) || a.name.localeCompare(b.name, 'bg'))
}

/** Works with Доставки (receiving, labelling, packing, trips, „Задачи“ of Офис): Администратор and Офис. */
export function canWorkDeliveries(profile: { roles?: unknown; role?: unknown } | null | undefined): boolean {
  const r = rolesOf(profile)
  return r.includes('admin') || r.includes('office')
}

/**
 * CEO (Владимир, 2026-12-02): the top line of management. Admins see the
 * turnover; only a CEO sees profit, margin, sales per seller and the stock in
 * money. A CEO always holds Администратор as well.
 */
export function isCeo(profile: { roles?: unknown; role?: unknown } | null | undefined): boolean {
  const r = rolesOf(profile)
  return r.includes('ceo') && r.includes('admin')
}

/**
 * May this person save these roles for that account? Only a CEO gives or takes
 * the CEO role, and only a CEO changes a CEO's account (otherwise any admin
 * could make themselves CEO, or take it away). The database refuses the same
 * (users_guard_ceo), this is the clear message first.
 * `before` is the account's roles now, null for a new account.
 */
export function ceoChangeError(
  actor: { roles?: unknown; role?: unknown } | null | undefined,
  before: readonly Role[] | null,
  after: readonly Role[],
): string | null {
  if (isCeo(actor)) return null
  const wasCeo = !!before?.includes('ceo')
  if (wasCeo) return 'Само CEO може да променя профила на CEO'
  if (after.includes('ceo')) return 'Само CEO може да дава ролята CEO'
  return null
}

/** Sells at the till: Продавач (and Администратор, who may look as a seller). */
export function canSell(profile: { roles?: unknown; role?: unknown } | null | undefined): boolean {
  const r = rolesOf(profile)
  return r.includes('admin') || r.includes('seller')
}

/**
 * Where a person starts after signing in.
 *
 * Офис starts at „Задачи“ only where the Доставки switch is on for them
 * (src/lib/deliveries/feature.ts): otherwise the admin area sends them back
 * here, which would loop. Without it they start at the till if they also sell,
 * else at „Моите продажби“, a page every signed-in person may open.
 */
export function homePath(
  profile: { roles?: unknown; role?: unknown; email?: unknown } | null | undefined,
  env: FeatureEnv = process.env,
): string {
  const r = rolesOf(profile)
  if (r.length === 0) return '/record-sale'
  if (r.includes('admin')) return '/dashboard'
  const email = typeof profile?.email === 'string' ? profile.email : null
  if (r.includes('office') && deliveriesEnabledFor(email, env)) return '/tasks'
  if (r.includes('seller')) return '/record-sale'
  if (r.includes('driver') && deliveriesActive(env)) return '/my-tasks'
  return '/my-sales'
}
