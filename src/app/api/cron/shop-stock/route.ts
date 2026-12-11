import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { runShopStockPush } from '@/lib/shop-stock/sync'

/**
 * Наличности към сайта, automatic: every 30 minutes from the GitHub Action
 * „Наличности към сайта“ (.github/workflows/shop-stock.yml). Vercel Hobby runs
 * its own crons only once a day.
 *
 * Does nothing unless „Автоматично“ is on in Настройки → Онлайн магазин.
 * /api/cron/* is public in proxy.ts, so the secret is checked here.
 */

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET
  if (!expected) return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 })
  if (request.headers.get('authorization') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const out = await runShopStockPush(createAdminClient(), { kind: 'auto' })
    if (!out.ok) return NextResponse.json({ skipped: true, reason: out.reason })
    return NextResponse.json({ summary: out.summary, ...out.result })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('cron shop stock failed:', msg)
    return NextResponse.json({ error: msg }, { status: 502 })
  }
}
