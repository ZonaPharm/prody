import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { cancelMeeting, getMeeting } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'

/** „Отмени срещата“: admins only. The invited get a notification. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!meetingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })
  if (me.role !== 'admin') return NextResponse.json({ error: 'Само администратор отменя срещи.' }, { status: 403 })

  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Няма такава среща' }, { status: 404 })
  const admin = createAdminClient()
  try {
    const meeting = await getMeeting(admin, id)
    if (!meeting) return NextResponse.json({ error: 'Няма такава среща' }, { status: 404 })
    if (meeting.cancelled_at) return NextResponse.json({ success: true })
    await cancelMeeting(admin, meeting, me.id)
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error('meetings: cancel failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да отменя срещата' }, { status: 500 })
  }
}
