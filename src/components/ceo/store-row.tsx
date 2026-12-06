import Link from 'next/link'
import { Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Sum } from '@/lib/ceo/period-sums'

export const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`
export const pct = (v: number) => `${v.toLocaleString('bg-BG', { maximumFractionDigits: 1 })} %`

export function PctBadge({ value, title }: { value: number | null; title?: string }) {
  if (value == null) return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600" title={title}><Minus className="h-3 w-3" aria-hidden />няма с какво</span>
  const flat = Math.abs(value) < 0.5
  const up = value > 0
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
      flat ? 'bg-slate-100 text-slate-700' : up ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {flat ? 'без промяна' : `${up ? '+' : '−'}${pct(Math.abs(value))}`}
    </span>
  )
}

const LABEL = 'text-[11px] text-slate-500'
const VALUE = 'text-sm font-medium tabular-nums text-slate-900'

/**
 * One store on „Развитие“ → „Обекти“. Every row has the same fixed places
 * (Владимир, 2026-12-06: „Разместване да се оправи“ — a long badge such as
 * „няма с какво“ pushed Оборот to a new line and Бройки to its own line):
 * - phone: name with Оборот and the badge on the right, then Печалба, Марж
 *   and Бройки in three equal columns;
 * - from md up: one row with fixed column widths, so the numbers line up
 *   from store to store whatever the badge says.
 */
export function StoreRow({ name, color, href, sum, prevLabel }: {
  name: string
  color: string
  href: string
  sum: Sum
  prevLabel: string
}) {
  return (
    <div data-store-row
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-3 py-3 sm:px-4 md:grid-cols-[minmax(7rem,1fr)_13rem_6rem_5rem_4rem]">
      <Link href={href} className="flex min-w-0 items-center gap-2 font-medium text-slate-900 hover:underline">
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />
        <span className="truncate">{name}</span>
      </Link>
      <div data-figure="revenue" className="min-w-0 text-right md:text-left">
        <div className={LABEL}>Оборот</div>
        <div className={cn('flex items-center justify-end gap-1.5 whitespace-nowrap md:justify-start', VALUE)}>
          {eur(sum.revenue)} <PctBadge value={sum.changePct} title={`${prevLabel}: ${eur(sum.prevRevenue)}`} />
        </div>
      </div>
      <div className="col-span-2 grid grid-cols-3 gap-x-4 md:contents">
        <div data-figure="profit" className="min-w-0">
          <div className={LABEL}>Печалба</div>
          <div className={VALUE}>{sum.profit == null ? '—' : eur(sum.profit)}</div>
        </div>
        <div data-figure="margin" className="min-w-0">
          <div className={LABEL}>Марж</div>
          <div className={VALUE}>{sum.marginPct == null ? '—' : pct(sum.marginPct)}</div>
        </div>
        <div data-figure="units" className="min-w-0">
          <div className={LABEL}>Бройки</div>
          <div className={VALUE}>{sum.units.toLocaleString('bg-BG')}</div>
        </div>
      </div>
    </div>
  )
}
