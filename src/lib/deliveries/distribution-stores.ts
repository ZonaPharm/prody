/**
 * Which stores get a field in „Разпределение“ (delivery and supplier order).
 *
 * A store is there when it is not the warehouse (the warehouse takes the rest) and
 * its tick „Участва в разпределението на доставки“ (stores.in_distribution) is on.
 * A store taken out keeps a split it already has: it stays where it has units
 * planned or shipped, so nothing disappears from an open delivery or order.
 * Before the column exists in the database it reads as undefined = in.
 */
export type DistributionStore = { id: string; is_warehouse: boolean; in_distribution?: boolean | null }

export function distributionStores<S extends DistributionStore>(stores: S[], usedStoreIds: Iterable<string> = []): S[] {
  const used = new Set(usedStoreIds)
  return stores.filter(s => !s.is_warehouse && (s.in_distribution !== false || used.has(s.id)))
}

/** Store ids with units in a plan given as { storeId: qty } records (orders, delivery drafts). */
export function storesInPlans(plans: Iterable<Record<string, number | string | null | undefined>>): string[] {
  const ids = new Set<string>()
  for (const plan of plans) {
    for (const [storeId, qty] of Object.entries(plan)) {
      const n = typeof qty === 'number' ? qty : Number(qty)
      if (Number.isFinite(n) && n > 0) ids.add(storeId)
    }
  }
  return [...ids]
}
