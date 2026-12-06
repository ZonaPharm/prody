import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { helpSchema } from '@/lib/meetings/meetings'
import { requestHelp } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'
import { logAction } from '@/lib/audit'

/**
 * „Искам помощ сега“ (Владимир, 2026-12-04): someone in a store asks the admins
 * for help. A meeting starts now with every active admin; they get a notification
 * and a „Среща сега“ card in Задачи. The page then opens the room, and the person
 * shares their screen.
 */
export async function POST(request: Request) {
  if (!meetingsEnabled()) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })

  const body = await parseBody(request, helpSchema)
  if (!body.ok) return body.response

  try {
    const meeting = await requestHelp(
      createAdminClient(),
      { id: me.id, name: me.display_name || me.email || '—', store: me.store },
      body.data.note || null,
    )
    await logAction({ action: 'meeting_help', userId: me.id, userName: me.display_name ?? undefined, entityType: 'meeting', entityId: meeting.id })
    return NextResponse.json({ success: true, id: meeting.id })
  } catch (e) {
    if (isMissingDbObject(e)) return NextResponse.json({ error: '„Срещи“ още не е включено в базата.' }, { status: 503 })
    console.error('meetings: help failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да повикам администратор' }, { status: 500 })
  }
}
