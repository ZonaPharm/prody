import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { requestError, scheduleSchema, sofiaToIso, startsTooEarly } from '@/lib/meetings/meetings'
import { adminsOf, createMeeting, listPeople } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'
import { logAction } from '@/lib/audit'

/**
 * „Насрочи среща“: admins (the CEO is always an admin) invite anyone. Everyone
 * else may ask for a meeting with admins only („Поискай среща“).
 */
export async function POST(request: Request) {
  if (!meetingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })

  const body = await parseBody(request, scheduleSchema)
  if (!body.ok) return body.response
  const v = body.data
  const starts = sofiaToIso(v.date, v.time)
  if (startsTooEarly(starts, Date.now())) {
    return NextResponse.json({ error: 'Този час вече мина. Избери по-късен.' }, { status: 400 })
  }

  const admin = createAdminClient()
  try {
    if (me.role !== 'admin') {
      const admins = new Set(adminsOf(await listPeople(admin)).map(p => p.id))
      const err = requestError(v.audience, v.invitees, admins, me.id)
      if (err) return NextResponse.json({ error: err }, { status: 403 })
    }
    const meeting = await createMeeting(
      admin,
      {
        title: v.title, notes: v.notes ?? null, starts_at: starts, duration_min: v.duration_min, audience: v.audience, invitees: v.invitees,
        // Only an admin marks a meeting to be recorded (and only an admin can start it).
        record: me.role === 'admin' && v.record === true,
      },
      { id: me.id, name: me.display_name },
    )
    await logAction({ action: 'meeting_scheduled', userId: me.id, userName: me.display_name ?? undefined, entityType: 'meeting', entityId: meeting.id, details: `${v.title}, ${v.date} ${v.time}` })
    return NextResponse.json({ success: true, id: meeting.id })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: '„Срещи“ още не е включено в базата.' }, { status: 503 })
    console.error('meetings: create failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да запиша срещата' }, { status: 500 })
  }
}
