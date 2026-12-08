import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { activeAdminGate } from '@/lib/errors/admin-gate'
import { listAllConversations } from '@/lib/assistant/audit-log'

export const dynamic = 'force-dynamic'

/** Настройки → AI → „Разговори“: everyone's conversations of the last 30 days. Admins only. */
export async function GET() {
  const gate = await activeAdminGate()
  if (!gate.ok) return gate.response
  return NextResponse.json({ conversations: await listAllConversations(createAdminClient()) })
}
