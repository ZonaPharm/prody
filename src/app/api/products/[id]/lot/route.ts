import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { hasRole } from '@/lib/roles'
import { isUuid } from '@/lib/deliveries/api'
import { lotSchema } from '@/lib/deliveries/schemas'

/**
 * Партида и срок of a product's stock WITHOUT a delivery line (from before the
 * deliveries). Stock from a delivery keeps its own on the delivery line. Admins
 * only; empty clears. Written with the service key, after the admin check.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false || !hasRole(profile, 'admin')) {
    return NextResponse.json({ error: 'Само администратор може да прави това' }, { status: 403 })
  }

  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Продуктът не е намерен' }, { status: 404 })

  let raw: unknown
  try { raw = await request.json() } catch { raw = null }
  const body = lotSchema.safeParse(raw)
  if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Невалидни данни' }, { status: 400 })

  const lot = body.data.lot_number?.trim() || null
  const expiry = body.data.expiry_date ?? null
  const admin = createAdminClient()
  const { data, error } = await (admin.from('products') as any)
    .update({ legacy_lot_number: lot, legacy_expiry_date: expiry })
    .eq('id', id)
    .select('id, name')
    .maybeSingle()
  if (error) {
    console.error('product lot update failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Партидата не можа да се запише' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Продуктът не е намерен' }, { status: 404 })

  await logAction({
    action: 'product_lot_without_delivery',
    userId: profile.id,
    userName: profile.display_name,
    entityType: 'product',
    entityId: id,
    details: `${data.name}: партида ${lot ?? '—'}, годен до ${expiry ?? '—'} (наличност без доставка)`,
  }, supabase as any)

  return NextResponse.json({ success: true, lot_number: lot, expiry_date: expiry })
}
