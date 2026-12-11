import { NextResponse } from 'next/server'
import { ceoGate } from '@/lib/ceo/gate'
import { sofiaToday } from '@/lib/date-utils'
import { previousRange, rangeError, type Range } from '@/lib/ceo/period'
import { fetchTraffic, umamiConfigured } from '@/lib/site-traffic/umami'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * GET /api/ceo/site-traffic?from=YYYY-MM-DD&to=YYYY-MM-DD — CEO only.
 * Visits to the web shop from Umami for the period (and the visits of the
 * period before), next to the shop's orders. Nothing is stored in Prody.
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const range: Range = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  const bad = rangeError(range, sofiaToday())
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  if (!umamiConfigured()) return NextResponse.json({ configured: false })

  try {
    const traffic = await fetchTraffic(range, previousRange(range))
    return NextResponse.json({ configured: true, ...traffic })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Umami не отговори'
    // Not console.error: an unreachable Umami is not an error in Prody.
    console.warn('site traffic:', message)
    return NextResponse.json({ configured: true, error: message }, { status: 502 })
  }
}
