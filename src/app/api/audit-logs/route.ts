import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction, logAuth } from '@/lib/audit'
import { hasRole } from '@/lib/roles'
import { BROWSER_ACTIONS } from '@/lib/audit-client'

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

const ENTITY_TYPE = { products: 'product', stores: 'store', categories: 'category' } as const

/**
 * POST /api/audit-logs — the few log lines that start in the browser:
 * { action: 'login' } right after signing in, and { action, entityId } after
 * the browser itself wrote a product (catalogue form), a store or a category
 * (Настройки). See src/lib/audit-client.ts.
 * Who did it comes from the session, never from the body, and only these
 * actions are taken, so nobody can write someone else's line or any other.
 */
export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any)
    .select('*').eq('id', user.id).maybeSingle()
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

  const rule = (BROWSER_ACTIONS as Record<string, { table: 'products' | 'stores' | 'categories'; adminOnly: boolean; gone?: boolean }>)[action]
  if (rule) {
    if (rule.adminOnly && !hasRole(profile, 'admin')) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    const entityId = typeof body?.entityId === 'string' ? body.entityId : ''
    if (!UUID.test(entityId)) return NextResponse.json({ error: 'Не е намерено' }, { status: 400 })
    const { data: row } = await (createAdminClient().from(rule.table) as any)
      .select('id, name').eq('id', entityId).maybeSingle()
    if (rule.gone ? row : !row) return NextResponse.json({ error: 'Не е намерено' }, { status: 404 })
    const name = rule.gone
      ? (typeof body?.name === 'string' ? body.name.trim().slice(0, 100) : '') || undefined
      : row.name
    await logAction({
      action, userId: profile.id, userName: profile.display_name,
      entityType: ENTITY_TYPE[rule.table], entityId, details: name,
    })
    return NextResponse.json({ success: true })
  }

  return NextResponse.json({ error: 'Непознато действие' }, { status: 400 })
}
