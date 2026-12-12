import { NextResponse } from 'next/server'
import { z } from 'zod'
import { ceoGate, isMissingDbObject } from '@/lib/ceo/gate'
import { sofiaToday } from '@/lib/date-utils'
import { previousRange, rangeError, type Range } from '@/lib/ceo/period'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'
import { fetchSiteTraffic, fetchTrafficOverview, type Chooser } from '@/lib/site-traffic/umami'
import { loadUmamiCreds } from '@/lib/site-traffic/settings-db'
import { readIncluded, setIncluded, siteRows, syncSites, type SiteRow } from '@/lib/site-traffic/sites-db'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MIGRATION = 'Изборът на сайтове още не е в базата: пуснете миграцията 20270105_umami.sql'

/**
 * GET /api/ceo/site-traffic?from=YYYY-MM-DD&to=YYYY-MM-DD[&site=ID] — CEO only.
 * Visits from Umami for the period (and the period before): the shop's site
 * in full, the other sites the CEO ticked with their visits, and the list of
 * every site for ticking. With `site`, that one site in full (drill-down).
 * Nothing but the CEO's ticks is stored in Prody.
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const range: Range = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  const bad = rangeError(range, sofiaToday())
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const admin = createAdminClient()
  const creds = await loadUmamiCreds(admin)
  if (!creds) return NextResponse.json({ configured: false })

  let rows: SiteRow[] = []
  let dbError: string | null = null

  try {
    const site = searchParams.get('site')
    if (site) {
      const choose: Chooser = async () => readIncluded(admin)
      return NextResponse.json({ configured: true, ...(await fetchSiteTraffic(creds, site, range, previousRange(range), choose)) })
    }
    const choose: Chooser = async (sites, shopId) => {
      try {
        const choices = await syncSites(admin, sites)
        rows = siteRows(sites, choices, shopId)
        return new Set(choices.filter(c => c.included).map(c => c.website_id))
      } catch (e) {
        dbError = isMissingDbObject(e) ? MIGRATION : ((e as { message?: string })?.message || 'Грешка в базата')
        rows = siteRows(sites, [], shopId)
        return new Set<string>()
      }
    }
    const overview = await fetchTrafficOverview(creds, range, previousRange(range), choose)
    return NextResponse.json({ configured: true, shop: overview.shop, others: overview.others, othersError: overview.othersError, sites: rows, dbError })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Umami не отговори'
    // Not console.error: an unreachable Umami is not an error in Prody.
    console.warn('site traffic:', message)
    return NextResponse.json({ configured: true, error: message }, { status: 502 })
  }
}

const Body = z.object({ id: z.string().min(1).max(100), included: z.boolean() })

/** PUT /api/ceo/site-traffic { id, included } — CEO only: whether a site counts. */
export async function PUT(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error
  const body = Body.safeParse(await request.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  try {
    const found = await setIncluded(createAdminClient(), body.data.id, body.data.included, gate.userId)
    if (!found) return NextResponse.json({ error: 'Няма такъв сайт' }, { status: 404 })
  } catch (e) {
    return NextResponse.json({ error: isMissingDbObject(e) ? MIGRATION : ((e as { message?: string })?.message || 'Грешка') }, { status: 500 })
  }
  await logAction({ action: 'ceo_sites_set', userId: gate.userId, entityType: 'umami_site', entityId: body.data.id, details: body.data.included ? 'Сайтът се брои' : 'Сайтът не се брои' })
  return NextResponse.json({ ok: true })
}
