import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fetchAll } from '@/lib/fetch-all'
import { sofiaToday } from '@/lib/date-utils'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { isMonth, monthOf, parseTarget } from '@/lib/ceo/plan'
import { addDays } from '@/lib/ceo/period'
import { logAction } from '@/lib/audit'

export const dynamic = 'force-dynamic'

const MISSING = 'Планът още не е в базата: пуснете миграцията 20261208_ceo_store_targets.sql'

/**
 * GET /api/ceo/targets?month=YYYY-MM-01 — CEO only: the plan per store for the
 * month, and what each store sold the month before (a hint for the form).
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const month = new URL(request.url).searchParams.get('month') || monthOf(sofiaToday())
  if (!isMonth(month)) return NextResponse.json({ error: 'Невалиден месец' }, { status: 400 })
  const admin = createAdminClient() as any

  const { data, error } = await admin.from('store_targets').select('store_id, revenue').eq('month', month)
  if (error) return NextResponse.json({ error: isMissingDbObject(error) ? MISSING : error.message }, { status: 500 })

  const prevFrom = monthOf(addDays(month, -1))
  let lastMonth: Record<string, number> = {}
  try {
    const rows = await fetchAll<any>(() => admin.rpc('sales_turnover_by_day', { p_from: prevFrom, p_to: addDays(month, -1) })
      .order('sale_date').order('store_id').order('sold_by'))
    for (const r of rows) lastMonth[r.store_id] = Math.round(((lastMonth[r.store_id] || 0) + Number(r.revenue)) * 100) / 100
  } catch { lastMonth = {} }

  return NextResponse.json({
    month,
    targets: Object.fromEntries((data || []).map((t: any) => [t.store_id, Number(t.revenue)])),
    lastMonth,
  })
}

/** PUT /api/ceo/targets { month, targets: { store_id: number | null } } — CEO only. */
export async function PUT(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = await request.json().catch(() => null)
  const month = body?.month
  const input = body?.targets
  if (!isMonth(month) || !input || typeof input !== 'object') return NextResponse.json({ error: 'Липсва месец или план' }, { status: 400 })

  const set: { store_id: string; revenue: number }[] = []
  const clear: string[] = []
  for (const [storeId, raw] of Object.entries(input)) {
    if (!/^[0-9a-f-]{36}$/i.test(storeId)) return NextResponse.json({ error: 'Непознат обект' }, { status: 400 })
    const v = parseTarget(raw)
    if (v === undefined) return NextResponse.json({ error: 'Планът е сума в евро над 0' }, { status: 400 })
    if (v === null) clear.push(storeId)
    else set.push({ store_id: storeId, revenue: v })
  }

  const admin = createAdminClient() as any
  const now = new Date().toISOString()
  if (set.length) {
    const { error } = await admin.from('store_targets')
      .upsert(set.map(t => ({ ...t, month, updated_by: gate.userId, updated_at: now })), { onConflict: 'store_id,month' })
    if (error) return NextResponse.json({ error: isMissingDbObject(error) ? MISSING : error.message }, { status: 500 })
  }
  if (clear.length) {
    const { error } = await admin.from('store_targets').delete().eq('month', month).in('store_id', clear)
    if (error) return NextResponse.json({ error: isMissingDbObject(error) ? MISSING : error.message }, { status: 500 })
  }
  await logAction({ action: 'ceo_targets_set', userId: gate.userId, details: `План за ${month}: ${set.length} обекта, махнати ${clear.length}`, metadata: { month, set, clear } })
  return NextResponse.json({ month, saved: set.length, cleared: clear.length })
}
