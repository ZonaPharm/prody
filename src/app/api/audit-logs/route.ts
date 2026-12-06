import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction, logAuth } from '@/lib/audit'

export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any).select('role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { searchParams } = new URL(request.url)
  const type = searchParams.get('type') || 'action'
  const action = searchParams.get('action')
  const userId = searchParams.get('user_id')
  const from = searchParams.get('from')
  const to = searchParams.get('to')
  const limit = parseInt(searchParams.get('limit') || '200')

  let query = (supabase.from('audit_logs') as any).select('*').order('created_at', { ascending: false }).limit(limit)
  if (type && type !== '__all__') query = query.eq('type', type)
  if (action && action !== '__all__') query = query.eq('action', action)
  if (userId) query = query.eq('user_id', userId)
  if (from) query = query.gte('created_at', from)
  if (to) query = query.lte('created_at', to)

  const { data } = await query
  return NextResponse.json(data || [])
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const PRODUCT_ACTIONS = new Set(['create_product', 'update_product'])

/**
 * POST /api/audit-logs — the few log lines that start in the browser:
 * { action: 'login' } right after signing in, and
 * { action: 'create_product' | 'update_product', entityId } after the
 * catalogue form saves (it writes the product from the browser).
 * Who did it comes from the session, never from the body, and only these
 * actions are taken, so nobody can write someone else's line or any other.
 */
export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any)
    .select('id, display_name, is_active').eq('id', user.id).maybeSingle()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await request.json().catch(() => null)
  const action = typeof body?.action === 'string' ? body.action : ''

  if (action === 'login') {
    await logAuth({
      action: 'login', userId: profile.id, userName: profile.display_name, status: 'success',
      details: (request.headers.get('user-agent') || '').slice(0, 200) || undefined,
    })
    return NextResponse.json({ success: true })
  }

  if (PRODUCT_ACTIONS.has(action)) {
    const entityId = typeof body?.entityId === 'string' ? body.entityId : ''
    if (!UUID.test(entityId)) return NextResponse.json({ error: 'Продуктът не е намерен' }, { status: 400 })
    const { data: product } = await (createAdminClient().from('products') as any)
      .select('id, name').eq('id', entityId).maybeSingle()
    if (!product) return NextResponse.json({ error: 'Продуктът не е намерен' }, { status: 404 })
    await logAction({
      action, userId: profile.id, userName: profile.display_name,
      entityType: 'product', entityId: product.id, details: product.name,
    })
    return NextResponse.json({ success: true })
  }

  return NextResponse.json({ error: 'Непознато действие' }, { status: 400 })
}
