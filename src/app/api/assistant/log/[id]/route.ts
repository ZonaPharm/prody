import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { activeAdminGate } from '@/lib/errors/admin-gate'
import { loadAudit } from '@/lib/assistant/audit-log'

export const dynamic = 'force-dynamic'

/** One conversation step by step: questions, what was looked up, answers. Admins only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Няма такъв разговор.' }, { status: 404 })
  const audit = await loadAudit(createAdminClient(), id)
  if (!audit) return NextResponse.json({ error: 'Няма такъв разговор.' }, { status: 404 })
  return NextResponse.json(audit)
}
