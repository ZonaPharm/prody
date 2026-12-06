import { createServerSupabaseClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { logAuth } from '@/lib/audit'

const LOGIN_URL = new URL('/login', process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').toString()

/** „Изход“ in „Логове“, before the session is gone. Never stops the sign-out. */
async function logSignOut(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>) {
  try {
    const { data: { user } } = await supabase.auth.getUser()
    if (user) await logAuth({ action: 'logout', userId: user.id, status: 'success' })
  } catch { /* no session: nothing to log */ }
}

export async function GET() {
  const supabase = await createServerSupabaseClient()
  await logSignOut(supabase)
  await supabase.auth.signOut()
  return NextResponse.redirect(LOGIN_URL)
}

export async function POST() {
  const supabase = await createServerSupabaseClient()
  await logSignOut(supabase)
  await supabase.auth.signOut()
  return NextResponse.redirect(LOGIN_URL, { status: 303 })
}
