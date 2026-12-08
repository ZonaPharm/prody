import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { hasRole, rolesOf, rolesText } from '@/lib/roles'
import { logAction } from '@/lib/audit'
import { isMissingTableError } from '@/lib/missing-table'
import { assistantConfigured } from '@/lib/assistant/access'
import { monthSpend, monthlyCap } from '@/lib/assistant/store'
import { isFull } from '@/lib/assistant/scope'

/**
 * Настройки → AI → „AI асистент“: who has access, the two switches for the
 * staff, the monthly cap and this month's spend. Admins only.
 *
 * Since 2026-12-06 any active person with a role can be ticked; what they see
 * is up to their roles (scope.ts). For non-admins it also takes the switch
 * „AI асистент за служителите“ (Владимир: on and off).
 */
async function signedInAdmin() {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null
  const { data: profile } = await (createAdminClient().from('users') as any).select('*').eq('id', user.id).maybeSingle()
  if (!profile || profile.is_active === false || !hasRole(profile, 'admin')) return null
  return { id: user.id as string, name: (profile.display_name || profile.email) as string }
}

const NOT_INSTALLED = 'Таблиците на AI асистента ги няма. Пуснете миграцията 20261113_ai_assistant.sql.'

export async function GET() {
  const me = await signedInAdmin()
  if (!me) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const db = createAdminClient()
  try {
    const [{ data: users }, { data: access, error }, spend, cap, { data: settings }] = await Promise.all([
      (db.from('users') as any).select('*').order('display_name'),
      (db.from('ai_assistant_access') as any).select('user_id, granted_at'),
      monthSpend(db),
      monthlyCap(db),
      (db.from('ai_assistant_settings') as any).select('*').eq('id', 1).maybeSingle(),
    ])
    if (error) throw error
    const granted = new Map<string, string>((access || []).map((a: any) => [a.user_id, a.granted_at]))
    const people = (users || [])
      .filter((u: any) => u.is_active !== false && rolesOf(u).length > 0)
      .map((u: any) => ({
        id: u.id,
        name: u.display_name || u.email,
        roles: rolesText(rolesOf(u)),
        admin: isFull({ roles: rolesOf(u) }),
        granted: granted.has(u.id),
        spent_usd: Math.round((spend.byUser.get(u.id) || 0) * 100) / 100,
      }))
      // Admins first, then everybody else, each by name.
      .sort((a: any, b: any) => Number(b.admin) - Number(a.admin) || String(a.name).localeCompare(String(b.name), 'bg'))
    return NextResponse.json({
      configured: assistantConfigured(),
      monthly_cap_usd: cap,
      spent_usd: Math.round(spend.total * 100) / 100,
      people,
      // null: the columns are not there yet (migration 20261230_ai_assistant_roles).
      staff_enabled: settings && 'staff_enabled' in settings ? settings.staff_enabled === true : null,
      staff_actions: settings && 'staff_actions' in settings ? settings.staff_actions === true : null,
    })
  } catch (err) {
    if (isMissingTableError(err)) return NextResponse.json({ error: NOT_INSTALLED }, { status: 503 })
    throw err
  }
}

const Grant = z.object({ user_id: z.string().uuid(), enabled: z.boolean() })
const Cap = z.object({ monthly_cap_usd: z.number().min(0).max(10000) })
const Switches = z.object({ staff_enabled: z.boolean().optional(), staff_actions: z.boolean().optional() })
  .refine(v => v.staff_enabled !== undefined || v.staff_actions !== undefined)

/** Gives or takes away access for one person. */
export async function POST(request: NextRequest) {
  const me = await signedInAdmin()
  if (!me) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const parsed = Grant.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Грешна заявка' }, { status: 400 })
  const { user_id, enabled } = parsed.data
  const db = createAdminClient()
  const { data: target } = await (db.from('users') as any).select('*').eq('id', user_id).maybeSingle()
  if (!target) return NextResponse.json({ error: 'Няма такъв потребител.' }, { status: 404 })
  if (enabled && (target.is_active === false || rolesOf(target).length === 0)) {
    return NextResponse.json({ error: 'Достъп може да има само активен служител с роля.' }, { status: 400 })
  }
  const { error } = enabled
    ? await (db.from('ai_assistant_access') as any).upsert({ user_id, granted_by: me.id }, { onConflict: 'user_id' })
    : await (db.from('ai_assistant_access') as any).delete().eq('user_id', user_id)
  if (error) {
    if (isMissingTableError(error)) return NextResponse.json({ error: NOT_INSTALLED }, { status: 503 })
    return NextResponse.json({ error: 'Записът не успя.' }, { status: 500 })
  }
  await logAction({
    action: enabled ? 'ai_access_granted' : 'ai_access_revoked',
    userId: me.id, userName: me.name, entityType: 'user', entityId: user_id,
    details: `${enabled ? 'Даде' : 'Спря'} достъп до AI асистента на ${target.display_name || target.email}`,
  })
  return NextResponse.json({ ok: true })
}

/** Changes the monthly cap. */
export async function PUT(request: NextRequest) {
  const me = await signedInAdmin()
  if (!me) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const parsed = Cap.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Таванът трябва да е между 0 и 10000 $.' }, { status: 400 })
  const db = createAdminClient()
  const cap = Math.round(parsed.data.monthly_cap_usd * 100) / 100
  const { error } = await (db.from('ai_assistant_settings') as any)
    .upsert({ id: 1, monthly_cap_usd: cap, updated_by: me.id, updated_at: new Date().toISOString() }, { onConflict: 'id' })
  if (error) {
    if (isMissingTableError(error)) return NextResponse.json({ error: NOT_INSTALLED }, { status: 503 })
    return NextResponse.json({ error: 'Записът не успя.' }, { status: 500 })
  }
  await logAction({
    action: 'ai_cap_changed', userId: me.id, userName: me.name, entityType: 'settings',
    details: `Месечен таван на AI асистента: ${cap.toFixed(2)} $`,
  })
  return NextResponse.json({ ok: true, monthly_cap_usd: cap })
}

/** The two switches for the staff: the assistant itself, and its cards. */
export async function PATCH(request: NextRequest) {
  const me = await signedInAdmin()
  if (!me) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  const parsed = Switches.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Грешна заявка' }, { status: 400 })
  const db = createAdminClient()
  const change: Record<string, unknown> = { id: 1, updated_by: me.id, updated_at: new Date().toISOString() }
  if (parsed.data.staff_enabled !== undefined) change.staff_enabled = parsed.data.staff_enabled
  if (parsed.data.staff_actions !== undefined) change.staff_actions = parsed.data.staff_actions
  const { error } = await (db.from('ai_assistant_settings') as any).upsert(change, { onConflict: 'id' })
  if (error) {
    if (isMissingTableError(error)) return NextResponse.json({ error: NOT_INSTALLED }, { status: 503 })
    if (error.code === 'PGRST204' || error.code === '42703') {
      return NextResponse.json({ error: 'Ключовете ги няма в базата. Пуснете миграцията 20261230_ai_assistant_roles.sql.' }, { status: 503 })
    }
    return NextResponse.json({ error: 'Записът не успя.' }, { status: 500 })
  }
  const parts = [
    parsed.data.staff_enabled !== undefined ? `асистент за служителите ${parsed.data.staff_enabled ? 'ВКЛ.' : 'ИЗКЛ.'}` : null,
    parsed.data.staff_actions !== undefined ? `действия за служителите ${parsed.data.staff_actions ? 'ВКЛ.' : 'ИЗКЛ.'}` : null,
  ].filter(Boolean)
  await logAction({ action: 'ai_staff_switch', userId: me.id, userName: me.name, entityType: 'settings', details: `AI: ${parts.join(', ')}` })
  return NextResponse.json({ ok: true })
}
