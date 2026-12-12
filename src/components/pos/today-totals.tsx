'use client'

import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { EMPTY_SUMS, euro, salesWord, type PaySums } from '@/lib/pos/today-totals'
import { cn } from '@/lib/utils'

/** How often the box reads again while the till is open and in front. */
const EVERY_MS = 60_000

/**
 * The seller's own takings today in this store, read from the server: on
 * opening, after every sale on this screen (refreshKey), when the tab comes
 * back to the front and once a minute. A failed read keeps the last numbers.
 */
export function useTodayTotals(storeId: string, refreshKey: number) {
  const [got, setGot] = useState<{ store: string; sums: PaySums } | null>(null)
  const [loading, setLoading] = useState(false)

  const read = useCallback(async () => {
    if (!storeId) return
    setLoading(true)
    try {
      const r = await fetch(`/api/pos/today?store=${storeId}`, { cache: 'no-store' })
      if (!r.ok) return
      const d = (await r.json()) as { store: string; mine: PaySums }
      if (d?.mine) setGot({ store: d.store, sums: d.mine })
    } catch {
      // No internet: the last numbers stay.
    } finally {
      setLoading(false)
    }
  }, [storeId])

  useEffect(() => {
    // Reads after mount and on every sale; the state is set when the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void read()
  }, [read, refreshKey])

  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void read() }
    const t = window.setInterval(again, EVERY_MS)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', again)
    }
  }, [read])

  return {
    sums: got && got.store === storeId ? got.sums : null,
    loading,
    refresh: read,
  }
}

/**
 * „Днес продадохте“: two boxes in the colours of the pay buttons
 * (blue = В брой, green = С карта), the total and the number of sales.
 */
export function TodayTotals({ sums, loading, onRefresh, className, title = 'Днес продадохте', showCount = true, onCloseTill }: {
  sums: PaySums | null
  /** „Край на деня“ (count the drawer, then the Z report), on the till only. */
  onCloseTill?: () => void
  /** „· 5 продажби“ after the title; off where the page counts sales itself. */
  showCount?: boolean
  /** „Днес продадохте“ on the till; „Моите продажби“ says the period. */
  title?: string
  loading?: boolean
  onRefresh?: () => void
  className?: string
}) {
  const s = sums ?? EMPTY_SUMS
  const known = sums !== null
  return (
    <section
      aria-label={title}
      data-testid="today-totals"
      className={cn('rounded-lg border bg-white p-2 sm:p-3', className)}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
        <p className="text-xs font-medium text-muted-foreground">
          {title}{showCount && known && s.sales > 0 ? ` · ${salesWord(s.sales)}` : ''}
        </p>
        <span className="flex items-center gap-1">
        {onCloseTill && (
          <button
            type="button"
            onClick={onCloseTill}
            data-testid="open-cash-close"
            className="rounded-md border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Край на деня
          </button>
        )}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Обнови сумите"
            className="rounded p-1 text-muted-foreground hover:bg-slate-100 hover:text-foreground"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </button>
        )}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
        <Box label="💵 В брой" value={known ? euro(s.cash) : '…'} testId="today-cash" className="border-blue-200 bg-blue-50 text-blue-900" />
        <Box label="💳 С карта" value={known ? euro(s.card) : '…'} testId="today-card" className="border-emerald-200 bg-emerald-50 text-emerald-900" />
        <Box label="Общо" value={known ? euro(s.total) : '…'} testId="today-total" className="border-slate-200 bg-slate-50 text-slate-900" />
      </div>
      {known && s.other > 0 && (
        <p className="mt-1 px-0.5 text-[11px] text-muted-foreground">В общото има и {euro(s.other)} с превод.</p>
      )}
    </section>
  )
}

function Box({ label, value, testId, className }: { label: string; value: string; testId: string; className?: string }) {
  return (
    <div className={cn('min-w-0 rounded-md border px-2 py-1.5', className)}>
      <p className="truncate text-[11px] leading-tight sm:text-xs">{label}</p>
      <p data-testid={testId} className="truncate text-base font-bold leading-tight tabular-nums sm:text-lg">{value}</p>
    </div>
  )
}

/** „В брой“ / „Карта“ / „Превод“ in the colours of the pay buttons, for a list of sales. */
export function PaymentBadge({ method, className }: { method: string | null; className?: string }) {
  const m = method || 'cash'
  const look = m === 'card'
    ? { text: 'Карта', cls: 'bg-emerald-100 text-emerald-800' }
    : m === 'cash'
      ? { text: 'В брой', cls: 'bg-blue-100 text-blue-800' }
      : { text: m === 'transfer' ? 'Превод' : m, cls: 'bg-slate-100 text-slate-700' }
  return (
    <span data-testid="payment-badge" className={cn('inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium', look.cls, className)}>
      {look.text}
    </span>
  )
}
