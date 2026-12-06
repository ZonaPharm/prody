import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { isCeo } from '@/lib/roles'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { rpcFailure } from '@/lib/deliveries/api'

/** Every leave route: a signed-in, active person. isCeo decides the rest (the database checks it again). */
export async function leaveGate(): Promise<
  { ok: true; userId: string; ceo: boolean } | { ok: false; response: NextResponse }
> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: profile } = await (supabase.from('users') as any).select('id, role, roles, is_active').eq('id', user.id).single()
  if (!profile || profile.is_active === false) return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { ok: true, userId: profile.id, ceo: isCeo(profile) }
}

/** A failed leave function: missing → 503, not allowed → 403, the rule's own message → 400/409. */
export function leaveFailure(fn: string, error: any): NextResponse {
  if (isMissingDbObject(error)) return NextResponse.json({ error: 'Отпуските още не са включени.' }, { status: 503 })
  if (error?.code === '42501') return NextResponse.json({ error: error.message }, { status: 403 })
  if (error?.code === '23P01') return NextResponse.json({ error: error.message }, { status: 409 })
  if (error?.hint === 'no_substitute') return NextResponse.json({ error: error.message, noSubstitute: true }, { status: 409 })
  return rpcFailure(fn, error, 'Не мина')
}
