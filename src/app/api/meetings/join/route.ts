import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { sofiaToday } from '@/lib/date-utils'
import { commonRoom, meetingsConfig, meetingUrl, signJitsiToken, TOKEN_TTL_SEC } from '@/lib/meetings/jitsi'
import { canJoin, COMMON_ROOM_NAME } from '@/lib/meetings/meetings'
import { getMeeting, isInvited, recordJoin } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'
import { logAction } from '@/lib/audit'

/**
 * „Влез“: checks that this person may enter now and gives a token for that one
 * room on our Jitsi. No meeting id = the room that is always open (everyone).
 * Admins enter as moderators (can mute, remove, end the meeting for all).
 */
// node:crypto signs the token.
export const runtime = 'nodejs'

const schema = z.object({ meetingId: z.string().uuid().nullable().optional() })

export async function POST(request: Request) {
  const cfg = meetingsConfig()
  if (!cfg) return NextResponse.json({ error: 'Срещите още не са настроени.' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })

  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const isAdmin = me.role === 'admin'
  const admin = createAdminClient()

  let room = commonRoom(cfg)
  let subject = COMMON_ROOM_NAME
  let meetingId: string | null = null
  let record = false
  if (body.data.meetingId) {
    try {
      const meeting = await getMeeting(admin, body.data.meetingId)
      if (!meeting) return NextResponse.json({ error: 'Няма такава среща' }, { status: 404 })
      const invited = isAdmin ? true : await isInvited(admin, meeting.id, me.id)
      const check = canJoin(meeting, { invited, admin: isAdmin }, Date.now(), sofiaToday())
      if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status })
      room = meeting.room
      subject = meeting.title
      meetingId = meeting.id
      record = meeting.record === true
    } catch (e) {
      console.error('meetings: join check failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return NextResponse.json({ error: 'Не успях да проверя срещата' }, { status: 500 })
    }
  }

  await recordJoin(admin, meetingId, room, me.id)
  await logAction({
    action: 'meeting_joined', userId: me.id, userName: me.display_name ?? undefined,
    entityType: 'meeting', entityId: meetingId ?? undefined, details: subject,
  })
  const name = me.display_name || me.email || 'Prody'
  const now = Math.floor(Date.now() / 1000)
  const jwt = signJitsiToken(cfg, room, { id: me.id, name, email: me.email, moderator: isAdmin }, now)
  return NextResponse.json({
    domain: cfg.domain,
    room,
    subject,
    jwt,
    name,
    url: meetingUrl(cfg, room, jwt),
    moderator: isAdmin,
    // An admin entering a meeting marked „Запиши“ starts the recording.
    record: record && isAdmin,
    expiresAt: new Date((now + TOKEN_TTL_SEC) * 1000).toISOString(),
  })
}
