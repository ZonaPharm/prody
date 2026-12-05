import { createServerSupabaseClient } from '@/lib/supabase/server'

/** The signed-in, active person for a „Срещи“ API route, or null. */
export async function meetingsUser(): Promise<
  { id: string; email: string | null; role: string; roles: string[]; display_name: string | null; store: string | null } | null
> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await (supabase.from('users') as any)
    .select('id, email, role, roles, display_name, is_active, store:stores!users_store_id_fkey(name)')
    .eq('id', user.id)
    .single()
  if (!profile || profile.is_active === false) return null
  return {
    id: profile.id,
    email: profile.email ?? null,
    role: profile.role,
    roles: Array.isArray(profile.roles) ? profile.roles : [],
    display_name: profile.display_name ?? null,
    store: profile.store?.name ?? null,
  }
}
