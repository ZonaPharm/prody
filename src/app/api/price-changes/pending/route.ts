import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/deliveries/api'
import { priceGate } from '@/lib/price-changes/api'
import { loadActive } from '@/lib/price-changes/data'

export const dynamic = 'force-dynamic'

/**
 * The new prices this person has not acknowledged yet in their store, for the
 * window on the till: the till's store (a seller covering another store gets
 * that one), else the person's own.
 */
export async function GET(request: Request) {
  const gate = await priceGate()
  if (!gate.ok) return gate.response
  const asked = new URL(request.url).searchParams.get('store')
  const storeId = asked && isUuid(asked) ? asked : gate.person.storeId
  if (!storeId) return NextResponse.json({ items: [] })
  try {
    const { items } = await loadActive(gate.admin, { id: gate.person.id, since: gate.person.since }, storeId)
    return NextResponse.json({
      items: items.filter(i => i.ackMine).map(i => ({
        rowId: i.rowId, name: i.name, oldPrice: i.oldPrice, newPrice: i.newPrice, units: i.units,
        changedAt: i.changedAt, labels: i.step !== 'none' && i.step !== 'done',
      })),
    })
  } catch (e) {
    console.error('price-changes/pending', e instanceof Error ? e.message : JSON.stringify(e))
    return NextResponse.json({ items: [] })
  }
}
