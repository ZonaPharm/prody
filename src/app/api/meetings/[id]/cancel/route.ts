import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { cancelMeeting, getMeeting } from '@/lib/meetings/data'
import { canCancel } from '@/lib/meetings/meetings'
import { meetingsUser } from '@/lib/meetings/api-user'
import { logAction } from '@/lib/audit'

/** „Отмени срещата“: admins, and whoever scheduled it. The invited get a notification. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!meetingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })

  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Няма такава среща' }, { status: 404 })
  const admin = createAdminClient()
  try {
    const meeting = await getMeeting(admin, id)
    if (!meeting) return NextResponse.json({ error: 'Няма такава среща' }, { status: 404 })
    if (!canCancel(meeting, { id: me.id, admin: me.role === 'admin' })) {
      return NextResponse.json({ error: 'Само администратор или който е насрочил срещата я отменя.' }, { status: 403 })
    }
    if (meeting.cancelled_at) return NextResponse.json({ success: true })
    await cancelMeeting(admin, meeting, me.id)
    await logAction({ action: 'meeting_cancelled', userId: me.id, userName: me.display_name ?? undefined, entityType: 'meeting', entityId: id })
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error('meetings: cancel failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да отменя срещата' }, { status: 500 })
  }
}
