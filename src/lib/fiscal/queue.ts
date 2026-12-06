/**
 * Sales waiting to reach Prody. The receipt is printed first (the device is in the
 * store and needs no internet); the sale goes into this queue at once and is sent to
 * the server right away, or when the internet is back. Kept in the browser
 * (localStorage), per seller, so closing the tab does not lose it.
 */

import type { PaymentMethod } from './erpnet'

export interface QueuedFiscal {
  receipt_id: string
  device_id: string
  unp: string
  request: unknown
  receipt_number: string | null
  receipt_datetime: string | null
  fiscal_memory_serial: string | null
  confirmed_by_hand: boolean
  printed_at: string
}

export interface QueuedSale {
  /** Made by the till; the server records a sale with this id once. */
  sale_group_id: string
  store_id: string
  payment_method: PaymentMethod
  sold_at: string
  items: { product_id: string; quantity: number; unit_price: number; name: string }[]
  total: number
  fiscal: QueuedFiscal
  /** Set once the internet was down when it was sold, or a send failed. */
  offline: boolean
  attempts: number
  /** The server refused it (not a network problem): it stays, shown to the seller. */
  rejected?: string
}

export interface QueueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export function queueKey(userId: string): string {
  return `prody:sale-queue:${userId}`
}

export function readQueue(storage: QueueStorage | null, userId: string): QueuedSale[] {
  if (!storage || !userId) return []
  try {
    const raw = storage.getItem(queueKey(userId))
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter(q => q && typeof q.sale_group_id === 'string') : []
  } catch {
    return []
  }
}

export function writeQueue(storage: QueueStorage | null, userId: string, queue: QueuedSale[]) {
  if (!storage || !userId) return
  storage.setItem(queueKey(userId), JSON.stringify(queue))
}

/** Adds a sale (once: the same id again replaces nothing). */
export function enqueue(queue: QueuedSale[], sale: QueuedSale): QueuedSale[] {
  return queue.some(q => q.sale_group_id === sale.sale_group_id) ? queue : [...queue, sale]
}

export function removeFromQueue(queue: QueuedSale[], saleGroupId: string): QueuedSale[] {
  return queue.filter(q => q.sale_group_id !== saleGroupId)
}

export function markAttempt(queue: QueuedSale[], saleGroupId: string, rejected?: string): QueuedSale[] {
  return queue.map(q => q.sale_group_id === saleGroupId
    ? { ...q, attempts: q.attempts + 1, offline: true, ...(rejected ? { rejected } : {}) }
    : q)
}

/** What the server wants for one queued sale (POST /api/sales/group). */
export function syncBody(sale: QueuedSale) {
  return {
    sale_group_id: sale.sale_group_id,
    store_id: sale.store_id,
    payment_method: sale.payment_method,
    sold_at: sale.sold_at,
    offline: sale.offline,
    items: sale.items.map(i => ({ product_id: i.product_id, quantity: i.quantity, unit_price: i.unit_price })),
    fiscal: sale.fiscal,
  }
}

/**
 * How a failed send is treated: a network error or a server error (5xx) is tried
 * again later; a refusal (4xx other than 401/408/429) will not change by trying, so
 * it is kept and shown. 401: the login ran out; it is tried again after logging in.
 */
export function isRetryable(status: number | null): boolean {
  if (status == null) return true
  if (status >= 500) return true
  return status === 401 || status === 408 || status === 429
}
