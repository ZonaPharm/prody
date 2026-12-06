/**
 * The id of a till sale (sale_group_id), made in the browser and kept until the
 * server confirms the sale. If the answer is lost and the seller taps „В брой“
 * again on the same cart, the same id goes again and the server records the sale
 * once (record_sale). A changed cart, or another store, is a new sale and gets a
 * new id.
 */
export type SaleAttempt = { key: string; id: string }

type Line = { product_id: string; quantity: number }

/** What makes two taps the same sale: the store and the cart (order ignored). */
export function cartKey(storeId: string, items: Line[]): string {
  const lines = items
    .map(i => `${i.product_id}x${i.quantity}`)
    .sort()
  return `${storeId}|${lines.join(',')}`
}

/** The id to send: the pending one for the same cart, otherwise a new one. */
export function attemptFor(prev: SaleAttempt | null, key: string, newId: () => string): SaleAttempt {
  return prev && prev.key === key ? prev : { key, id: newId() }
}

/** The seller's message after the server answered OK. */
export function savedMessage(res: { duplicate?: boolean; payment_method?: string }): string {
  if (!res.duplicate) return 'Продажбата е записана'
  const how = res.payment_method === 'card' ? 'с карта' : res.payment_method === 'cash' ? 'в брой' : ''
  return how ? `Продажбата вече беше записана (${how})` : 'Продажбата вече беше записана'
}
