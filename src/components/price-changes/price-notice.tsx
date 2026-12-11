'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, Tag } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { formatMoney } from '@/lib/deliveries/format'
import { cn } from '@/lib/utils'

export type PendingPrice = {
  rowId: string
  name: string
  oldPrice: number | null
  newPrice: number | null
  units: number
  changedAt: string
  /** New labels are coming from Офис. */
  labels: boolean
}

const EVERY_MS = 5 * 60_000

/**
 * New prices this person has not acknowledged in the till's store. Asked when the
 * till opens, when the store changes, when the tab comes back, and every 5 minutes.
 */
export function usePriceNotice(storeId: string) {
  const [got, setGot] = useState<{ store: string; items: PendingPrice[] }>({ store: '', items: [] })
  const items = got.store === storeId ? got.items : []

  const read = useCallback(() => {
    if (!storeId) return
    fetch(`/api/price-changes/pending?store=${storeId}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { items?: PendingPrice[] } | null) => { if (d) setGot({ store: storeId, items: d.items ?? [] }) })
      .catch(() => {})
  }, [storeId])

  useEffect(() => {
    read()
    const t = window.setInterval(read, EVERY_MS)
    const onFocus = () => { if (document.visibilityState === 'visible') read() }
    document.addEventListener('visibilitychange', onFocus)
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', onFocus) }
  }, [read])

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ack = async () => {
    if (!items.length) return
    setSaving(true)
    setError(null)
    try {
      const r = await fetch('/api/price-changes/ack', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ row_ids: items.map(i => i.rowId) }),
      })
      if (!r.ok) {
        const d = await r.json().catch(() => ({}))
        throw new Error(d.error || 'Не можа да се запише')
      }
      setGot({ store: storeId, items: [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не можа да се запише')
    } finally {
      setSaving(false)
    }
  }
  return { items, open: items.length > 0, ack, saving, error }
}

/**
 * „Нова цена“ on the till (Владимир, 11.12): the window does not close without
 * „Разбрах“; each seller presses it for themselves. The till already sells at the
 * new price; the stickers on the shelf may still say the old one.
 */
export function PriceNoticeDialog({ items, open, saving, error, onAck }: {
  items: PendingPrice[]
  open: boolean
  saving: boolean
  error: string | null
  onAck: () => void
}) {
  const labels = items.some(i => i.labels)
  return (
    <Dialog open={open} onOpenChange={() => { /* only „Разбрах“ closes it */ }}>
      <DialogContent
        className="max-w-md [&>button:last-child]:hidden"
        onEscapeKeyDown={e => e.preventDefault()}
        onPointerDownOutside={e => e.preventDefault()}
        onInteractOutside={e => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Tag className="h-5 w-5 text-primary" />{items.length === 1 ? 'Нова цена' : 'Нови цени'}</DialogTitle>
          <DialogDescription>
            Касата вече продава на новата цена. Етикетите по рафта може още да са със старата: кажете на клиента.
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto space-y-2">
          <ul className="space-y-2">
            {items.map(i => {
              const up = i.oldPrice != null && i.newPrice != null && i.newPrice > i.oldPrice
              return (
                <li key={i.rowId} className="rounded-md border p-3">
                  <p className="font-medium leading-snug break-words">{i.name}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm">
                    <span className="text-muted-foreground line-through">{formatMoney(i.oldPrice)}</span>
                    <span>→</span>
                    <span className={cn('text-base font-semibold', up ? 'text-red-700' : 'text-emerald-700')}>{formatMoney(i.newPrice)}</span>
                    {up ? <ArrowUp className="h-4 w-4 text-red-700" aria-label="поскъпва" /> : <ArrowDown className="h-4 w-4 text-emerald-700" aria-label="поевтинява" />}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">При вас: {i.units} бр. със стария етикет{i.labels ? ' · идват нови етикети от Офиса' : ''}</p>
                </li>
              )
            })}
          </ul>
          {labels && <p className="text-xs text-muted-foreground">Новите етикети идват с пратка. Когато ги получите, сменете ги и натиснете „Сменени“ в „Задачи“.</p>}
          {error && <p className="text-sm text-red-700">{error}</p>}
        </div>
        <Button className="h-12 text-base" onClick={onAck} disabled={saving}>{saving ? 'Записва…' : 'Разбрах'}</Button>
      </DialogContent>
    </Dialog>
  )
}

export type StorePrice = { productId: string; price: number; left: number }

/**
 * „До изчерпване“: the products the till sells at the old price in this store, with
 * how many old units are left (the database charges the same, store_price()).
 */
export function useStorePrices(storeId: string) {
  const [got, setGot] = useState<{ store: string; map: Map<string, StorePrice> }>({ store: '', map: new Map() })
  useEffect(() => {
    if (!storeId) return
    let gone = false
    const read = () => fetch(`/api/price-changes/till-prices?store=${storeId}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { prices?: StorePrice[] } | null) => {
        if (!gone && d) setGot({ store: storeId, map: new Map((d.prices ?? []).map(p => [p.productId, p])) })
      })
      .catch(() => {})
    read()
    const t = window.setInterval(read, EVERY_MS)
    return () => { gone = true; window.clearInterval(t) }
  }, [storeId])
  return got.store === storeId ? got.map : new Map<string, StorePrice>()
}

/** The products with the store's old prices put in. */
export function withStorePrices<T extends { id: string; price: number | null }>(list: T[], prices: Map<string, StorePrice>): T[] {
  if (prices.size === 0) return list
  return list.map(p => {
    const sp = prices.get(p.id)
    return sp ? { ...p, price: sp.price } : p
  })
}
