/**
 * Who is asking, and so what the assistant may look at.
 *
 * Владимир (2026-12-06): every role gets the assistant, but only as far as the
 * role goes, and nothing about anybody else. A seller asks how something is
 * done, what they sold today, what came to their store, their own leave; never
 * a colleague's sales or the shop's figures.
 *
 * This is enforced here, on the server, by giving the model only the tools of
 * the person's roles. The "only me" tools (self-tools.ts) take the person and
 * their store from this object, which comes from the session and the users row,
 * never from the model or the browser. The prompt says the same, but the
 * prompt is not what keeps the data in.
 */
import { rolesOf, type Role } from '@/lib/roles'

export type Who = {
  userId: string
  name: string
  roles: Role[]
  /** The person's own (home) store. */
  storeId: string | null
}

export function whoFrom(profile: { id: string; display_name?: string | null; email?: string | null; store_id?: string | null; roles?: unknown; role?: unknown }): Who {
  return {
    userId: profile.id,
    name: profile.display_name || profile.email || '—',
    roles: rolesOf(profile),
    storeId: profile.store_id ?? null,
  }
}

/** Admins (and the CEO, who is always an admin too) get the whole assistant: every figure, drafts, files. */
export function isFull(who: Pick<Who, 'roles'>): boolean {
  return who.roles.includes('admin')
}

/** The guides (src/lib/assistant/guides) this person's roles need, in reading order. */
export function guidesFor(who: Pick<Who, 'roles'>): GuideKey[] {
  const r = who.roles
  const out: GuideKey[] = []
  if (r.includes('admin')) out.push('admin')
  if (r.includes('admin') && r.includes('ceo')) out.push('ceo')
  // An admin's guide already covers Офис work and the till; the others get theirs.
  if (!r.includes('admin')) {
    if (r.includes('seller') || r.includes('accountant')) out.push('seller')
    if (r.includes('office')) out.push('office')
    if (r.includes('driver')) out.push('driver')
  }
  return out
}
export type GuideKey = 'admin' | 'ceo' | 'seller' | 'office' | 'driver'

/** The screens a role can open, for links in answers. Only these may be linked. */
const SCREENS: Record<Role, [string, string][]> = {
  admin: [
    ['/dashboard', 'Табло'], ['/catalog', 'Каталог'], ['/sales', 'Продажби'], ['/reports', 'Отчети'],
    ['/inventory', 'Инвентаризация'], ['/deliveries', 'Доставки'], ['/deliveries/labels', 'Етикетиране'],
    ['/deliveries/trips', 'Курсове'], ['/deliveries/low-stock', 'Ниски наличности'], ['/deliveries/orders', 'Поръчки'],
    ['/requests', 'Заявки'], ['/tasks', 'Задачи'], ['/leave', 'Отпуски'], ['/meetings', 'Срещи'],
    ['/settings', 'Настройки'], ['/record-sale', 'Каса'], ['/assistant', 'AI асистент'],
  ],
  ceo: [['/ceo', 'Развитие']],
  office: [
    ['/tasks', 'Задачи'], ['/deliveries/labels', 'Етикетиране'], ['/deliveries/trips', 'Курсове'],
    ['/deliveries/low-stock', 'Ниски наличности'], ['/leave', 'Отпуски'], ['/meetings', 'Срещи'], ['/assistant', 'AI асистент'],
  ],
  seller: [
    ['/record-sale', 'Каса (Запиши продажба)'], ['/my-sales', 'Моите продажби'], ['/my-requests', 'Заявки'],
    ['/my-shipments', 'Пратки'], ['/my-tasks', 'Задачи'], ['/low-stock', 'Ниски наличности'],
    ['/my-leave', 'Отпуски'], ['/my-meetings', 'Срещи'], ['/my-assistant', 'AI асистент'],
  ],
  driver: [['/my-tasks', 'Задачи'], ['/my-leave', 'Отпуски'], ['/my-assistant', 'AI асистент']],
  accountant: [['/my-sales', 'Моите продажби'], ['/my-leave', 'Отпуски'], ['/my-assistant', 'AI асистент']],
}

export function screensFor(who: Pick<Who, 'roles'>): [string, string][] {
  const seen = new Map<string, string>()
  // An admin has everything in one layout; the others only their own screens.
  const roles: Role[] = isFull(who) ? who.roles.filter(r => r === 'admin' || r === 'ceo') : who.roles
  for (const r of roles) for (const [href, label] of SCREENS[r] ?? []) if (!seen.has(href)) seen.set(href, label)
  return [...seen.entries()]
}
