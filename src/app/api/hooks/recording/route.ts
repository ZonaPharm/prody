import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { hookAuthorized, recordingHookSchema, recordingReadyText } from '@/lib/meetings/recordings'
import { saveRecording } from '@/lib/meetings/data'

/**
 * Called by the Jitsi server (Jibri's finalize script) when a recording is ready:
 * { room, file, size }. Public in src/proxy.ts (a server has no session), so it
 * checks MEETINGS_HOOK_SECRET itself and refuses without it.
 */
export async function POST(request: Request) {
  if (!hookAuthorized(request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = await parseBody(request, recordingHookSchema)
  if (!body.ok) return body.response
  try {
    const r = await saveRecording(createAdminClient(), { room: body.data.room, file: body.data.file, size: body.data.size ?? null }, recordingReadyText)
    return NextResponse.json({ success: true, id: r.id, meeting: r.meeting?.id ?? null, duplicate: r.duplicate })
  } catch (e) {
    console.error('recording hook failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да запиша записа' }, { status: 500 })
  }
}
