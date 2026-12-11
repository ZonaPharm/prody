import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesActive } from '@/lib/deliveries/feature'
import { countUnread, loadTasks } from '@/lib/deliveries/tasks-data'
import { allowedArea, tasksFor, viewerOf } from '@/lib/tasks/who'
import { NO_WAITING, waitingFor } from '@/lib/tasks/waiting'

export const dynamic = 'force-dynamic'

/**
 * GET /api/tasks/waiting?area=admin|seller: what waits for the signed-in person,
 * for the „Чака те“ strip and the count on the bell (src/components/tasks/waiting.tsx).
 * Read only, the same cards as their Задачи page.
 */
export async function GET(request: Request) {
  if (!deliveriesActive()) return NextResponse.json(NO_WAITING)

  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const asked = new URL(request.url).searchParams.get('area') === 'admin' ? 'admin' : 'seller'
  const viewAsSeller = (await cookies()).get('prody_view_as')?.value === 'seller'
  const area = allowedArea(profile, asked, viewAsSeller)

  const [{ tasks }, unread] = await Promise.all([
    loadTasks(supabase, createAdminClient(), tasksFor(profile, area)),
    countUnread(supabase, profile.id).catch(() => 0),
  ])
  return NextResponse.json(waitingFor(tasks, unread, viewerOf(profile)), {
    headers: { 'Cache-Control': 'no-store' },
  })
}
