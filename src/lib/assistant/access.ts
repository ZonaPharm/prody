/**
 * Who may use the AI assistant: an active person whose name an admin ticked in
 * Настройки → AI. Checked on the server on every request, from the database,
 * never from anything the browser sends.
 *
 * Since 2026-12-06 any role can be ticked (Владимир: as far as the role goes).
 * What each person may look at is decided by their roles (scope.ts,
 * registry.toolsFor): only admins get sales, logs and drafts.
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { rolesOf } from '@/lib/roles'
import { isFull, whoFrom, type Who } from './scope'
import { staffSwitches, type StaffSwitches } from './store'
import { isMissingTableError } from '@/lib/missing-table'

export type AssistantUser = { id: string; name: string; email: string; who: Who; switches: StaffSwitches }

export type AccessResult =
  | { ok: true; user: AssistantUser }
  | { ok: false; status: 401 | 403 | 503; error: string }

/**
 * Pure part of the check (tested): may this users row use the assistant, given
 * the access row and the switch „AI асистент за служителите“? Admins need only
 * their tick; everybody else needs the switch on too.
 */
export function mayUseAssistant(profile: { role?: unknown; roles?: unknown; is_active?: unknown } | null, granted: boolean, staffOn = false): boolean {
  if (!profile || profile.is_active === false) return false
  const roles = rolesOf(profile)
  if (!roles.length || !granted) return false
  return isFull({ roles }) || staffOn
}

/** For the menus: show „AI асистент“ to this person? (ticked, and for non-admins the switch on) */
export async function mayOpenAssistant(profile: { id: string; role?: unknown; roles?: unknown; is_active?: unknown }): Promise<boolean> {
  try {
    const [granted, switches] = await Promise.all([isGranted(profile.id), staffSwitches(createAdminClient())])
    return mayUseAssistant(profile, granted, switches.staff)
  } catch {
    return false
  }
}

export async function isGranted(userId: string): Promise<boolean> {
  const { data, error } = await (createAdminClient().from('ai_assistant_access') as any)
    .select('user_id').eq('user_id', userId).maybeSingle()
  if (error) {
    if (isMissingTableError(error)) return false
    throw error
  }
  return !!data
}

/** For API routes: the signed-in person, if they may use the assistant. */
export async function assistantAccess(): Promise<AccessResult> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, status: 401, error: 'Не сте влезли.' }
  const { data: profile } = await (createAdminClient().from('users') as any)
    .select('*').eq('id', user.id).maybeSingle()
  const db = createAdminClient()
  const [granted, switches] = profile ? await Promise.all([isGranted(user.id), staffSwitches(db)]) : [false, { staff: false, actions: false }]
  if (!mayUseAssistant(profile, granted, switches.staff)) return { ok: false, status: 403, error: 'Нямате достъп до AI асистента.' }
  return { ok: true, user: { id: user.id, name: profile.display_name || profile.email, email: profile.email || '', who: whoFrom(profile), switches } }
}

export function assistantConfigured(): boolean {
  return !!process.env.DEEPSEEK_API_KEY
}
