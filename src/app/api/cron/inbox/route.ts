import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkMailbox, processQueue } from '@/lib/inbox/service'

export const runtime = 'nodejs'
export const maxDuration = 300

/**
 * Every 15 minutes (GitHub Actions, .github/workflows/inbox-check.yml): check
 * the mailbox, then read the waiting documents. Authorization: Bearer CRON_SECRET
 * (/api/cron/* is public in proxy.ts, so the secret is checked here).
 */
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 })
  if (request.headers.get('authorization') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const db = createAdminClient()
  const check = await checkMailbox(db)
  const read = await processQueue(db, 220_000)
  return NextResponse.json({ check, read })
}
