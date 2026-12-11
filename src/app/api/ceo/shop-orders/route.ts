import { NextResponse } from 'next/server'
import { ceoGate } from '@/lib/ceo/gate'
import { sofiaToday } from '@/lib/date-utils'
import { previousRange, rangeError, type Range } from '@/lib/ceo/period'
import { fetchShopOrders, shopAdminOrderUrl, shopOrdersConfigured } from '@/lib/shop-orders/fetch'
import { summarize } from '@/lib/shop-orders/summary'

export const dynamic = 'force-dynamic'
// A long period from a slow shop can take a while (pages of 100 orders).
export const maxDuration = 60

/**
 * GET /api/ceo/shop-orders?from=YYYY-MM-DD&to=YYYY-MM-DD — CEO only.
 * The web shop's orders for the period, summed up by day, source, campaign,
 * coupon, city, device, payment and product, with the period before for
 * comparison and the orders themselves (without personal data) for drilling
 * down. Read from the shop on every call; nothing is stored in Prody.
 */
export async function GET(request: Request) {
  const gate = await ceoGate()
  if (gate.error) return gate.error

  const { searchParams } = new URL(request.url)
  const range: Range = { from: searchParams.get('from') || '', to: searchParams.get('to') || '' }
  const bad = rangeError(range, sofiaToday())
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  if (!shopOrdersConfigured()) return NextResponse.json({ configured: false })

  const prevRange = previousRange(range)
  const [cur, prev] = await Promise.allSettled([fetchShopOrders(range), fetchShopOrders(prevRange)])
  if (cur.status === 'rejected') {
    const message = cur.reason instanceof Error ? cur.reason.message : 'Магазинът не отговори'
    // Not console.error: a slow or refusing shop is expected now and then and
    // would turn every opening into a new entry in „Грешки“.
    console.warn('shop orders:', message)
    return NextResponse.json({ configured: true, error: message }, { status: 502 })
  }

  const summary = summarize(cur.value.orders, range)
  const prevSummary = prev.status === 'fulfilled' ? summarize(prev.value.orders, prevRange) : null
  const adminUrl = shopAdminOrderUrl(0)

  return NextResponse.json({
    configured: true,
    range,
    prev: prevRange,
    summary,
    prevTotals: prevSummary ? { orders: prevSummary.totals.orders, value: prevSummary.totals.value } : null,
    orders: cur.value.orders,
    truncated: cur.value.truncated,
    // „…post=0&action=edit“: the screen puts the order id in place of the 0.
    adminUrl: adminUrl ? adminUrl.replace('post=0', 'post={id}') : null,
  })
}
