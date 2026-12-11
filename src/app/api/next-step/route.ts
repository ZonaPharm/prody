import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canWorkDeliveries, hasRole } from '@/lib/roles'
import { ADMIN_KINDS, NotYours, isServerKind, loadNextStep } from '@/lib/next-step/load'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function count(v: string | null): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

/**
 * GET /api/next-step?kind=…&id=…: „Какво следва“ after a step, read from the
 * state as it is now (src/lib/next-step/load.ts). Read only; asked by the
 * window in src/components/next-step/next-step.tsx right after the step
 * succeeded. Answers 204 when there is nothing to say.
 */
export async function GET(request: Request) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase types are out of date (CLAUDE.md)
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const sp = new URL(request.url).searchParams
  const kind = sp.get('kind') ?? ''
  const id = sp.get('id')
  if (!isServerKind(kind)) return NextResponse.json({ error: 'Непозната стъпка' }, { status: 400 })
  if (id && !UUID.test(id)) return NextResponse.json({ error: 'Невалиден номер' }, { status: 400 })

  const deliveries = canWorkDeliveries(profile)
  if (ADMIN_KINDS.has(kind) && !deliveries) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  try {
    const info = await loadNextStep(supabase, createAdminClient(), {
      kind,
      id,
      counts: { labelled: count(sp.get('labelled')), ready: count(sp.get('ready')), signals: count(sp.get('signals')) },
      viewer: {
        id: profile.id,
        admin: hasRole(profile, 'admin'),
        office: hasRole(profile, 'office'),
        storeId: profile.store_id ?? null,
        deliveries,
      },
    })
    if (!info) return new NextResponse(null, { status: 204 })
    return NextResponse.json(info, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (e instanceof NotYours) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    // The step itself is done; only the hint failed. Say nothing rather than an error.
    console.error('[next-step]', kind, e instanceof Error ? e.message : e)
    return new NextResponse(null, { status: 204 })
  }
}
