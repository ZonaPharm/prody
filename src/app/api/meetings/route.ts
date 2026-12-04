import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { scheduleSchema, sofiaToIso, startsTooEarly } from '@/lib/meetings/meetings'
import { createMeeting } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'

/** „Насрочи среща“: admins (the CEO is always an admin) only. */
export async function POST(request: Request) {
  if (!meetingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })
  if (me.role !== 'admin') return NextResponse.json({ error: 'Само администратор насрочва срещи.' }, { status: 403 })

  const body = await parseBody(request, scheduleSchema)
  if (!body.ok) return body.response
  const v = body.data
  const starts = sofiaToIso(v.date, v.time)
  if (startsTooEarly(starts, Date.now())) {
    return NextResponse.json({ error: 'Този час вече мина. Избери по-късен.' }, { status: 400 })
  }

  try {
    const meeting = await createMeeting(
      createAdminClient(),
      { title: v.title, notes: v.notes ?? null, starts_at: starts, duration_min: v.duration_min, audience: v.audience, invitees: v.invitees },
      { id: me.id, name: me.display_name },
    )
    return NextResponse.json({ success: true, id: meeting.id })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: '„Срещи“ още не е включено в базата.' }, { status: 503 })
    console.error('meetings: create failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да запиша срещата' }, { status: 500 })
  }
}
