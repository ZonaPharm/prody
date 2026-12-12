/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase client is untyped here (src/types/supabase.ts is stale) */
import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { mayActOn } from './access'

const DATE = /^\d{4}-\d{2}-\d{2}$/
export const isIsoDate = (v: unknown): v is string => typeof v === 'string' && DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

export async function warehouseIdOf(admin: any): Promise<string | null> {
  const { data } = await admin.from('stores').select('id').eq('is_warehouse', true).eq('is_active', true).limit(1).maybeSingle()
  return data?.id ?? null
}

type Gate =
  | { ok: true; user: { id: string; display_name: string | null }; admin: any; storeName: string }
  | { ok: false; response: NextResponse }

/** Signed in, active and allowed on this store (src/lib/expiry/access.ts). */
export async function expiryGate(storeId: unknown): Promise<Gate> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (typeof storeId !== 'string' || !isUuid(storeId)) {
    return { ok: false, response: NextResponse.json({ error: 'Изберете обект' }, { status: 400 }) }
  }
  const admin = createAdminClient()
  const [{ data: profile }, warehouse, { data: store }] = await Promise.all([
    (admin.from('users') as any).select('id, role, roles, store_id, is_active, display_name, email').eq('id', user.id).maybeSingle(),
    warehouseIdOf(admin),
    (admin.from('stores') as any).select('id, name').eq('id', storeId).maybeSingle(),
  ])
  if (!store) return { ok: false, response: NextResponse.json({ error: 'Обектът не е намерен' }, { status: 404 }) }
  if (!mayActOn(profile, storeId, warehouse)) {
    return { ok: false, response: NextResponse.json({ error: 'Нямате достъп до този обект' }, { status: 403 }) }
  }
  return { ok: true, user: { id: profile.id, display_name: profile.display_name || profile.email || null }, admin, storeName: store.name }
}
