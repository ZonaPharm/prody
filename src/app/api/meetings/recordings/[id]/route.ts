import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { canWatch, recordingsConfig, signedRecordingUrl } from '@/lib/meetings/recordings'
import { getRecording, hideRecording, isInvited } from '@/lib/meetings/data'
import { meetingsUser } from '@/lib/meetings/api-user'
import { logAction } from '@/lib/audit'

/** A link to watch one recording, valid for a few hours: admins, or who was invited. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const cfg = recordingsConfig()
  if (!cfg) return NextResponse.json({ error: 'Записите още не са настроени.' }, { status: 404 })
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Няма такъв запис' }, { status: 404 })
  const admin = createAdminClient()
  try {
    const rec = await getRecording(admin, id)
    if (!rec) return NextResponse.json({ error: 'Няма такъв запис' }, { status: 404 })
    const isAdmin = me.role === 'admin'
    const invited = !isAdmin && rec.meeting_id ? await isInvited(admin, rec.meeting_id, me.id) : false
    if (!canWatch(rec, { admin: isAdmin, invited })) {
      return NextResponse.json({ error: 'Нямаш достъп до този запис.' }, { status: 403 })
    }
    return NextResponse.json({ url: signedRecordingUrl(cfg, rec.file_path, Math.floor(Date.now() / 1000)) })
  } catch (e) {
    console.error('recording link failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да отворя записа' }, { status: 500 })
  }
}

/** „Скрий записа“: admins only. It leaves the list; the file is removed on the server by its own clean-up. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const me = await meetingsUser()
  if (!me) return NextResponse.json({ error: 'Влез отново в Prody и опитай пак.' }, { status: 401 })
  if (me.role !== 'admin') return NextResponse.json({ error: 'Само администратор маха записи.' }, { status: 403 })
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Няма такъв запис' }, { status: 404 })
  try {
    await hideRecording(createAdminClient(), id, me.id)
    await logAction({ action: 'meeting_recording_removed', userId: me.id, userName: me.display_name ?? undefined, entityType: 'meeting_recording', entityId: id })
    return NextResponse.json({ success: true })
  } catch (e) {
    console.error('recording hide failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не мина' }, { status: 500 })
  }
}
