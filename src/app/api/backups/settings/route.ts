import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { logAction } from '@/lib/audit'

/**
 * Настройки → Бекъпи: whether the nightly backup e-mail also goes out when
 * everything worked (email_settings.backup_success_mail). Problems are always
 * mailed. Only an active admin may change it.
 */
export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role, is_active, display_name').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin' || profile.is_active === false) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  if (typeof body?.successMail !== 'boolean') {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }

  const { error } = await (supabase.from('email_settings') as any)
    .update({ backup_success_mail: body.successMail, updated_at: new Date().toISOString() })
    .eq('id', 1)
  if (error) {
    console.error('backup mail setting save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Настройката не можа да се запази' }, { status: 500 })
  }

  await logAction({
    action: 'settings_update',
    userId: user.id,
    userName: profile.display_name,
    entityType: 'email_settings',
    details: `backup_success_mail=${body.successMail}`,
  }, supabase)
  return NextResponse.json({ successMail: body.successMail })
}
