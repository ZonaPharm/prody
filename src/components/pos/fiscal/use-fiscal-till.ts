'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { TillDevice } from '@/lib/fiscal/server'
import { BridgeError, printReceipt, printServiceReceipt } from '@/lib/fiscal/bridge'
import { buildReceiptRequest, receiptFooterLines, devicePaymentType, terminalOnDevice, receiptTotal, VAT_GROUPS, type PaymentMethod, type ReceiptLine, type VatGroup } from '@/lib/fiscal/erpnet'
import { addBlock, BLOCK_SIZE, EMPTY_POOL, poolLeft, REFILL_BELOW, takeUnp, type UnpBlock, type UnpPool } from '@/lib/fiscal/unp'
import {
  enqueue, isRetryable, markAttempt, readQueue, removeFromQueue, syncBody, writeQueue,
  type QueuedFiscal, type QueuedSale, type QueueStorage,
} from '@/lib/fiscal/queue'
import type { CartItem } from '../cart-types'

/**
 * The till with a касов апарат. The receipt is printed first, through ErpNet.FP on
 * this computer, which needs no internet; then the sale goes into a queue in the
 * browser and on to Prody, now or when the internet is back. Sale numbers (УНП)
 * come in blocks while online, so there are always some for the offline hours.
 */

/** Pause between the customer's receipt and the store's copy of the card slip (Владимир: 5 s). */
export const SLIP_COPY_DELAY_MS = 5000

export type SellOutcome =
  /** Printed; the sale is queued (and probably already sent). */
  | { status: 'printed'; warnings: string[]; queued: QueuedSale }
  /** The device refused (no paper, cover open, …). Nothing is recorded. */
  | { status: 'refused'; error: string }
  /** ErpNet.FP did not answer: nothing was printed. */
  | { status: 'unreachable'; error: string }
  /** The answer was lost: the seller says whether the receipt came out. */
  | { status: 'unknown'; error: string; pending: QueuedSale }
  /** No sale numbers left and no internet to get more. */
  | { status: 'no-numbers'; error: string }

function storage(): (QueueStorage & { removeItem(k: string): void }) | null {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

function poolKey(userId: string, deviceId: string) {
  return `prody:unp-pool:${userId}:${deviceId}`
}

function readPool(userId: string, deviceId: string): UnpPool {
  try {
    const raw = storage()?.getItem(poolKey(userId, deviceId))
    const p = raw ? JSON.parse(raw) : null
    return p && Array.isArray(p.blocks) && typeof p.next === 'number' ? p : EMPTY_POOL
  } catch {
    return EMPTY_POOL
  }
}

function writePool(userId: string, deviceId: string, pool: UnpPool) {
  storage()?.setItem(poolKey(userId, deviceId), JSON.stringify(pool))
}

/** One tab at a time takes a number or changes the queue (two tabs of the till must not take the same УНП). */
async function exclusive<T>(name: string, fn: () => T | Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined
  if (locks?.request) return locks.request(name, fn)
  return fn()
}

export function vatGroupOf(value: string | null | undefined): VatGroup {
  return VAT_GROUPS.includes(value as VatGroup) ? (value as VatGroup) : 'Б'
}

export function cartLines(items: CartItem[]): ReceiptLine[] {
  return items.map(i => ({
    name: i.product.name,
    quantity: i.qty,
    unitPrice: i.product.price ?? 0,
    vatGroup: vatGroupOf(i.product.vat_group),
  }))
}

export function useFiscalTill({ device, userId, storeId, sellerName = null }: { device: TillDevice | null; userId: string; storeId: string; sellerName?: string | null }) {
  const [online, setOnline] = useState(true)
  const [queue, setQueue] = useState<QueuedSale[]>([])
  const [numbersLeft, setNumbersLeft] = useState<number | null>(null)
  const syncing = useRef(false)
  const deviceId = device?.id ?? ''

  const reloadQueue = useCallback(() => setQueue(readQueue(storage(), userId)), [userId])

  const refill = useCallback(async () => {
    if (!device || !userId) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const left = poolLeft(readPool(userId, device.id))
    setNumbersLeft(left)
    if (left >= REFILL_BELOW) return
    try {
      const res = await fetch('/api/fiscal/blocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: device.id }),
      })
      if (!res.ok) return
      const block = (await res.json()) as UnpBlock
      await exclusive(`prody-unp-${userId}`, () => {
        const pool = addBlock(readPool(userId, device.id), block)
        writePool(userId, device.id, pool)
        setNumbersLeft(poolLeft(pool))
      })
    } catch { /* offline: the numbers left will do, or the seller is told */ }
  }, [device, userId])

  /** Sends what is in the queue, oldest first. A refusal stays in the queue, shown. */
  const sync = useCallback(async () => {
    if (syncing.current || !userId) return
    syncing.current = true
    try {
      for (const sale of readQueue(storage(), userId)) {
        if (sale.rejected) continue
        let status: number | null = null
        let error = ''
        try {
          const res = await fetch('/api/sales/group', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(syncBody(sale)),
          })
          status = res.status
          if (res.ok) {
            await exclusive(`prody-queue-${userId}`, () => {
              writeQueue(storage(), userId, removeFromQueue(readQueue(storage(), userId), sale.sale_group_id))
            })
            continue
          }
          error = (await res.json().catch(() => ({})))?.error || `Грешка ${res.status}`
        } catch {
          status = null
        }
        await exclusive(`prody-queue-${userId}`, () => {
          writeQueue(storage(), userId, markAttempt(readQueue(storage(), userId), sale.sale_group_id, isRetryable(status) ? undefined : error))
        })
        // No internet: the rest would fail the same way.
        if (status == null) break
      }
    } finally {
      syncing.current = false
      reloadQueue()
    }
  }, [userId, reloadQueue])

  useEffect(() => {
    if (!device) return
    const up = () => { setOnline(true); void sync(); void refill() }
    const down = () => setOnline(false)
    // Reads the browser's online flag and the stored queue: only after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOnline(navigator.onLine)
    reloadQueue()
    void refill()
    void sync()
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    // Another tab of the till changed the queue.
    const onStorage = (e: StorageEvent) => { if (e.key?.startsWith('prody:sale-queue:')) reloadQueue() }
    window.addEventListener('storage', onStorage)
    // A queue left over (the internet came back without an event, a 5xx): try again.
    const timer = setInterval(() => { if (readQueue(storage(), userId).some(q => !q.rejected)) void sync() }, 30_000)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
      window.removeEventListener('storage', onStorage)
      clearInterval(timer)
    }
  }, [device, userId, sync, refill, reloadQueue])

  const keep = useCallback(async (sale: QueuedSale) => {
    await exclusive(`prody-queue-${userId}`, () => {
      writeQueue(storage(), userId, enqueue(readQueue(storage(), userId), sale))
    })
    reloadQueue()
    void sync()
  }, [userId, reloadQueue, sync])

  /** Prints the receipt for the cart and, when it came out, queues the sale. */
  const sell = useCallback(async (items: CartItem[], payment: PaymentMethod, extra: { slip?: string[] } = {}): Promise<SellOutcome> => {
    if (!device) throw new Error('no fiscal device')
    const lines = cartLines(items)

    const taken = await exclusive(`prody-unp-${userId}`, () => {
      const t = takeUnp(readPool(userId, device.id))
      if (t) writePool(userId, device.id, t.pool)
      return t
    })
    if (!taken) {
      void refill()
      return { status: 'no-numbers', error: 'Свършиха номерата за бонове. Нужен е интернет за момент, после опитайте пак.' }
    }
    setNumbersLeft(poolLeft(readPool(userId, device.id)))
    if (poolLeft(readPool(userId, device.id)) < REFILL_BELOW) void refill()

    const paymentType = devicePaymentType(payment, device)
    // The device sends the sum to the card terminal and waits for the customer.
    const onTerminal = payment === 'card' && terminalOnDevice(device)
    const request = buildReceiptRequest({ unp: taken.unp, lines, payment, paymentType, operator: device.operator, operatorPassword: device.operator_password, comments: extra.slip,
      // The store's own text (Настройки → Касови апарати), after the payment and the card data.
      footer: receiptFooterLines({ lines: device.receipt_footer, sellerLine: device.receipt_seller_line, sellerName }),
    })
    const receiptId = crypto.randomUUID()
    const soldAt = new Date().toISOString()
    const base: Omit<QueuedFiscal, 'receipt_number' | 'receipt_datetime' | 'fiscal_memory_serial' | 'confirmed_by_hand'> = {
      receipt_id: receiptId,
      device_id: device.id,
      unp: taken.unp,
      request,
      printed_at: soldAt,
    }
    const sale = (fiscal: QueuedFiscal): QueuedSale => ({
      sale_group_id: crypto.randomUUID(),
      store_id: storeId,
      payment_method: payment,
      sold_at: soldAt,
      items: items.map(i => ({ product_id: i.product.id, quantity: i.qty, unit_price: i.product.price ?? 0, name: i.product.name })),
      total: receiptTotal(lines),
      fiscal,
      offline: typeof navigator !== 'undefined' && navigator.onLine === false,
      attempts: 0,
    })

    try {
      const result = await printReceipt(device.bridge_url, device.printer_id, request, receiptId.replace(/-/g, ''), { cardTerminal: onTerminal })
      if (!result.ok) return { status: 'refused', error: result.error || 'Касовият апарат не отпечата бона' }
      const queued = sale({
        ...base,
        receipt_number: result.receiptNumber ?? null,
        receipt_datetime: result.receiptDateTime ?? null,
        fiscal_memory_serial: result.fiscalMemorySerial ?? null,
        // A success without a number (some devices): the seller saw it come out.
        confirmed_by_hand: !result.receiptNumber,
      })
      await keep(queued)
      const warnings = [...result.warnings]
      // The store's copy of the card slip, as Mistral prints it (the terminal has no printer).
      if (extra.slip?.length) {
        try {
          // Time to tear off the customer's receipt before the store's copy prints.
          await new Promise(r => setTimeout(r, SLIP_COPY_DELAY_MS))
          const copy = await printServiceReceipt(device.bridge_url, device.printer_id, extra.slip)
          if (!copy.ok) warnings.push(`Копието на бележката от терминала не излезе: ${copy.error ?? 'грешка'}`)
        } catch {
          warnings.push('Копието на бележката от терминала не излезе')
        }
      }
      return { status: 'printed', warnings, queued }
    } catch (e) {
      if (e instanceof BridgeError && e.kind === 'unknown') {
        return {
          status: 'unknown',
          error: e.message,
          pending: sale({ ...base, receipt_number: null, receipt_datetime: null, fiscal_memory_serial: null, confirmed_by_hand: true }),
        }
      }
      return { status: 'unreachable', error: e instanceof Error ? e.message : 'Няма връзка с касовия апарат' }
    }
  }, [device, userId, storeId, sellerName, refill, keep])

  /** A sale the server refused: send it again (after the cause was fixed, e.g. a product reactivated). */
  const retryRejected = useCallback(async (saleGroupId: string) => {
    await exclusive(`prody-queue-${userId}`, () => {
      writeQueue(storage(), userId, readQueue(storage(), userId).map(q => q.sale_group_id === saleGroupId ? { ...q, rejected: undefined } : q))
    })
    reloadQueue()
    void sync()
  }, [userId, reloadQueue, sync])

  /** „Да, бонът излезе“ after a lost answer. */
  const confirmPrinted = useCallback((pending: QueuedSale) => keep(pending), [keep])

  return {
    enabled: !!device,
    online,
    queue,
    waiting: queue.filter(q => !q.rejected).length,
    rejected: queue.filter(q => q.rejected),
    numbersLeft,
    blockSize: BLOCK_SIZE,
    sell,
    confirmPrinted,
    retryRejected,
    sync,
    deviceId,
  }
}
