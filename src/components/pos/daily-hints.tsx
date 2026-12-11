'use client'

import { useEffect, useState } from 'react'
import { CalendarClock, Lightbulb, Package } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { ProductInfoButton } from '@/components/products/product-info'
import { getImageSrc } from '@/lib/images'
import { hintsClosedKey } from '@/lib/pos/daily-hints'
import { formatExpiry } from '@/lib/products/lots'
import type { DailyHint } from '@/lib/pos/daily-hints-data'
import type { ExpiredAtTill } from '@/lib/expiry/expiry'
import { cn } from '@/lib/utils'

function storage() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

/**
 * „Днес може да предложите“: once a day, at the first opening of the till in a
 * store, a small window with a few products that have been standing there, each
 * with a line on how to offer it. „Ясно“ closes it until tomorrow; the chip next
 * to the heading opens it again. Nothing here blocks a sale.
 */
export function useDailyHints(storeId: string, userId: string) {
  // Kept with the store they are for, so a switch of store shows none until its own arrive.
  const [got, setGot] = useState<{ store: string; list: DailyHint[]; expired: ExpiredAtTill[] }>({ store: '', list: [], expired: [] })
  const hints = got.store === storeId ? got.list : []
  // Products with expired units in this store: the till says so when one goes into the cart.
  const expired = got.store === storeId ? got.expired : []
  const [day, setDay] = useState('')
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!storeId) return
    let gone = false
    fetch(`/api/pos/hints?store=${storeId}`)
      .then(r => (r.ok ? r.json() : null))
      .then((d: { day: string; hints: DailyHint[]; expired?: ExpiredAtTill[] } | null) => {
        if (gone || !d) return
        setGot({ store: storeId, list: d.hints ?? [], expired: d.expired ?? [] })
        if (!d.hints?.length) return
        setDay(d.day)
        if (!storage()?.getItem(hintsClosedKey(userId, storeId, d.day))) setOpen(true)
      })
      .catch(() => {})
    return () => { gone = true }
  }, [storeId, userId])

  const close = () => {
    setOpen(false)
    try { storage()?.setItem(hintsClosedKey(userId, storeId, day), '1') } catch {}
  }
  return { hints, expired, open, setOpen, close }
}

/** The small chip that opens the window again (shown once there are hints). */
export function DailyHintsChip({ count, onClick, className }: { count: number; onClick: () => void; className?: string }) {
  if (count === 0) return null
  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="daily-hints-chip"
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-xs font-medium text-amber-900',
        'hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400',
        className,
      )}
    >
      <Lightbulb className="h-3.5 w-3.5" aria-hidden />
      Днешни предложения
    </button>
  )
}

/** Only to remind: no button to add, the seller offers them when it fits (Владимир). */
export function DailyHintsDialog({ hints, open, onClose }: {
  hints: DailyHint[]
  open: boolean
  onClose: () => void
}) {
  return (
    <Dialog open={open && hints.length > 0} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg gap-3 rounded-xl p-4 sm:p-6" data-testid="daily-hints" onOpenAutoFocus={e => e.preventDefault()}>
        <DialogHeader className="space-y-1 pr-6 text-left">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <Lightbulb className="h-5 w-5 shrink-0 text-amber-500" aria-hidden />
            Днес може да предложите
          </DialogTitle>
          <DialogDescription>
            {hints.some(h => h.expiry_date)
              ? 'Някои изтичат скоро, предложете ги първи. Останалите стоят при вас от известно време.'
              : 'Тези продукти стоят при вас от известно време. Ако стане дума, споменете ги на клиента.'}
          </DialogDescription>
        </DialogHeader>

        <ul className="-mx-1 max-h-[60vh] space-y-2 overflow-y-auto px-1">
          {hints.map(h => (
              <li key={h.product_id} className="flex gap-3 rounded-lg border border-slate-200 bg-white p-2.5" data-testid="daily-hint">
                <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-slate-100">
                  {h.image_url
                    ? <img src={getImageSrc(h.image_url)} alt="" className="h-full w-full object-cover" />
                    : <div className="flex h-full w-full items-center justify-center"><Package className="h-7 w-7 text-slate-300" aria-hidden /></div>}
                  <ProductInfoButton
                    product={{ id: h.product_id, name: h.name, price: h.price, image_url: h.image_url }}
                    className="left-1 top-1"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 break-words text-sm font-semibold leading-snug text-slate-900">{h.name}</p>
                    {h.price != null && <span className="shrink-0 text-sm tabular-nums text-slate-700">{h.price.toFixed(2)} €</span>}
                  </div>
                  <p className="mt-1 break-words text-[13px] leading-snug text-slate-700">
                    {h.tip ?? 'Отворете „i“ за описанието на продукта.'}
                  </p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {h.expiry_date && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-900" data-testid="daily-hint-expiry">
                        <CalendarClock className="h-3 w-3" aria-hidden />годен до {formatExpiry(h.expiry_date)}
                      </span>
                    )}
                    <span>в магазина: {h.units} бр.</span>
                  </p>
                </div>
              </li>
          ))}
        </ul>

        <Button type="button" className="w-full" onClick={onClose} data-testid="daily-hints-ok">Ясно</Button>
      </DialogContent>
    </Dialog>
  )
}
