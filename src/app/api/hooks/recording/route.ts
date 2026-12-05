import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { parseBody } from '@/lib/deliveries/api'
import { hookAuthorized, hookSecretOf, recordingHookSchema, recordingReadyText } from '@/lib/meetings/recordings'
import { saveRecording } from '@/lib/meetings/data'

/**
 * Called by the Jitsi server (Jibri's finalize script) when a recording is ready:
 * { room, path, size } with the header X-Hook-Secret. Public in src/proxy.ts (a
 * server has no session), so it checks MEETINGS_HOOK_SECRET itself and refuses
 * without it. The same path may come twice: it is saved once.
 */
export async function POST(request: Request) {
  if (!hookAuthorized(hookSecretOf(request.headers))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = await parseBody(request, recordingHookSchema)
  if (!body.ok) return body.response
  try {
    const r = await saveRecording(createAdminClient(), body.data, recordingReadyText)
    return NextResponse.json({ success: true, id: r.id, meeting: r.meeting?.id ?? null, duplicate: r.duplicate })
  } catch (e) {
    console.error('recording hook failed:', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ error: 'Не успях да запиша записа' }, { status: 500 })
  }
}
