import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { hasRole } from '@/lib/roles'

/**
 * For API routes only admins may call: the signed-in, active admin, or the
 * answer to send back (401 not signed in, 403 anyone else).
 */
export async function adminApiUser(): Promise<
  { ok: true; user: { id: string; email: string; display_name: string | null } } | { ok: false; response: NextResponse }
> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the generated types are out of date (CLAUDE.md)
  const { data: profile } = await (supabase.from('users') as any)
    .select('*')
    .eq('id', user.id)
    .single()
  if (!profile || profile.is_active === false || !hasRole(profile, 'admin')) {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { ok: true, user: { id: profile.id, email: profile.email, display_name: profile.display_name ?? null } }
}
