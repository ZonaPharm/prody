import { logAction } from '@/lib/audit'
import { formatShipmentNumber } from '@/lib/deliveries/format'

/**
 * A shipment to a външен склад (Телекомплект) is accepted the moment the trip leaves:
 * nobody works there to count it (Владимир, 2026-12-11: „като склад трябва да ги
 * третираме“). The person in Офис who sent the trip accepts it in full; a count that
 * turns out different later is fixed with „Поправи приемането“ or a ревизия.
 *
 * Only for our own driver. A courier shipment waits for the courier, as for any store.
 * Before 20261225_external_storage no store is external, so nothing happens.
 */

type ShipmentRow = { id: string; number?: number | null; status: string; store?: { is_external_storage?: boolean | null; name?: string } | { is_external_storage?: boolean | null; name?: string }[] | null }

/** The trip's shipments that went to a външен склад and still wait to be accepted. */
export function externalShipmentsToAccept(rows: ShipmentRow[]): ShipmentRow[] {
  return rows.filter(r => {
    const store = Array.isArray(r.store) ? r.store[0] : r.store
    return r.status === 'sent' && store?.is_external_storage === true
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function acceptExternalStorageShipments(admin: any, tripId: string, user: { id: string; display_name: string }): Promise<number> {
  const { data } = await admin.from('shipments')
    .select('id, number, status, store:stores!shipments_store_id_fkey(*)')
    .eq('trip_id', tripId)
  const todo = externalShipmentsToAccept((data ?? []) as ShipmentRow[])
  let accepted = 0
  for (const ship of todo) {
    const { data: lines, error: linesError } = await admin.from('shipment_lines').select('id, qty').eq('shipment_id', ship.id)
    if (linesError || !lines?.length) {
      console.error(`Външен склад: редовете на ${formatShipmentNumber(ship.number)} не се прочетоха`, linesError?.message ?? 'няма редове')
      continue
    }
    const { error } = await admin.rpc('confirm_shipment', {
      p_shipment_id: ship.id,
      p_user: user.id,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      p_lines: lines.map((l: any) => ({ line_id: l.id, received_qty: l.qty, reason: null, note: null })),
    })
    if (error) {
      console.error(`Външен склад: ${formatShipmentNumber(ship.number)} не се прие при изпращане`, error.message)
      continue
    }
    accepted++
    const store = Array.isArray(ship.store) ? ship.store[0] : ship.store
    await logAction({
      action: 'shipment_received',
      userId: user.id,
      userName: user.display_name,
      entityType: 'shipment',
      entityId: ship.id,
      details: `${formatShipmentNumber(ship.number)}, ${store?.name ?? 'външен склад'}: приета при изпращане (външен склад)`,
    })
  }
  return accepted
}
