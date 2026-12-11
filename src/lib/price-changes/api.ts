/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { hasRole } from '@/lib/roles'
import { isUuid } from '@/lib/deliveries/api'
import { isMissingPriceChanges } from './data'

export type PricePerson = {
  id: string
  name: string | null
  admin: boolean
  office: boolean
  storeId: string | null
  since: string | null
}

type Gate =
  | { ok: true; person: PricePerson; admin: any }
  | { ok: false; response: NextResponse }

/** Signed in and active; the roles decide each action (model.ts mayOnRow). */
export async function priceGate(): Promise<Gate> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const admin = createAdminClient()
  const { data: p } = await (admin.from('users') as any)
    .select('id, role, roles, store_id, is_active, display_name, email, created_at').eq('id', user.id).maybeSingle()
  if (!p || p.is_active === false) return { ok: false, response: NextResponse.json({ error: 'Нямате достъп' }, { status: 403 }) }
  return {
    ok: true,
    admin,
    person: {
      id: p.id,
      name: p.display_name || p.email || null,
      admin: p.role === 'admin' || hasRole(p, 'admin'),
      office: hasRole(p, 'office'),
      storeId: p.store_id ?? null,
      since: p.created_at ?? null,
    },
  }
}

/** A list of row ids from the body: uuids only, at most 500. */
export function idList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const ids = [...new Set(v.filter((x): x is string => typeof x === 'string' && isUuid(x)))]
  return ids.length && ids.length <= 500 && ids.length === v.length ? ids : null
}

export function failed(where: string, error: { code?: string; message?: string } | null | undefined) {
  if (isMissingPriceChanges(error)) return NextResponse.json({ error: 'Функцията още не е включена' }, { status: 503 })
  console.error(where, JSON.stringify(error))
  return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
}
