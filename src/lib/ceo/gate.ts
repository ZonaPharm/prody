import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { isCeo } from '@/lib/roles'

/** For CEO-only API routes: the signed-in CEO's id, or the response to send back. */
export async function ceoGate(): Promise<{ userId: string; error?: undefined } | { error: NextResponse; userId?: undefined }> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: profile } = await (supabase.from('users') as any).select('role, roles').eq('id', user.id).single()
  if (!isCeo(profile)) return { error: NextResponse.json({ error: 'Само за CEO' }, { status: 403 }) }
  return { userId: user.id }
}

export const isMissingDbObject = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code
  return code === 'PGRST202' || code === '42883' || code === '42P01' || code === 'PGRST205'
}
