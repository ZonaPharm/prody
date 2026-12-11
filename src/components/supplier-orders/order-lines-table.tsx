import type { ReactNode } from 'react'
import { ProductThumb } from '@/components/deliveries/product-picker'
import type { SplitTable } from '@/lib/supplier-orders/split-table'
import { cn } from '@/lib/utils'

export type TableLine = {
  name: string
  image?: string | null
  quantity: number
  /** Small grey line under the name: stock now, a note to the supplier. */
  meta?: ReactNode
}

/**
 * An order at a glance: products down, stores across, each cell how many go
 * there, Офис for the rest and Общо (what we order) last, with totals under
 * every column. On a phone each product is a card with its stores as small
 * boxes, in the same order every time. Without a split only the quantities.
 */
export function OrderLinesTable({ lines, split, className }: {
  lines: TableLine[]
  split: SplitTable | null
  className?: string
}) {
  const cols = split?.columns ?? []
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  return (
    <div className={className}>
      {/* Computer and tablet */}
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full border-collapse text-sm" data-testid="order-table">
          <thead>
            <tr className="border-b text-xs text-slate-500">
              <th className="w-8 py-2 pl-3 text-left font-medium">№</th>
              <th className="py-2 pl-2 text-left font-medium">Продукт</th>
              {cols.map(c => (
                <th key={c.name} className={cn('px-2 py-2 text-center font-medium', c.warehouse && 'bg-slate-50')}>
                  <span className="block max-w-[96px] truncate" title={c.name}>{c.name}</span>
                </th>
              ))}
              <th className="py-2 pl-2 pr-3 text-right font-semibold text-slate-700">{cols.length ? 'Общо' : 'Брой'}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b last:border-b-0 align-middle hover:bg-slate-50/60" data-testid="order-table-row">
                <td className="py-2 pl-3 text-xs tabular-nums text-slate-400">{i + 1}</td>
                <td className="py-2 pl-2">
                  <div className="flex items-center gap-2.5">
                    {l.image !== undefined && <ProductThumb src={l.image} size={32} />}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{l.name}</div>
                      {l.meta && <div className="text-xs text-slate-500">{l.meta}</div>}
                    </div>
                  </div>
                </td>
                {cols.map((c, ci) => {
                  const n = split!.rows[i]?.[ci] ?? 0
                  return (
                    <td key={c.name} className={cn('px-2 py-2 text-center tabular-nums', c.warehouse && 'bg-slate-50')}>
                      {n > 0 ? <span className="font-medium text-slate-900">{n}</span> : <span className="text-slate-300">–</span>}
                    </td>
                  )
                })}
                <td className="py-2 pl-2 pr-3 text-right text-base font-semibold tabular-nums whitespace-nowrap">{l.quantity}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-200 font-semibold">
              <td className="py-2 pl-3" />
              <td className="py-2 pl-2 text-slate-700">Общо</td>
              {cols.map(c => (
                <td key={c.name} className={cn('px-2 py-2 text-center tabular-nums', c.warehouse && 'bg-slate-50')}>{c.units}</td>
              ))}
              <td className="py-2 pl-2 pr-3 text-right text-base tabular-nums whitespace-nowrap">{units} бр.</td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Phone */}
      <ul className="divide-y sm:hidden" data-testid="order-cards">
        {lines.map((l, i) => {
          const cells = cols.map((c, ci) => ({ c, n: split!.rows[i]?.[ci] ?? 0 })).filter(x => x.n > 0)
          return (
            <li key={i} className="space-y-2 px-3 py-2.5" data-testid="order-card">
              <div className="flex items-start gap-2">
                <span className="w-5 pt-0.5 text-xs tabular-nums text-slate-400">{i + 1}</span>
                {l.image !== undefined && <ProductThumb src={l.image} size={32} />}
                <div className="min-w-0 flex-1">
                  <div className="break-words text-sm font-medium text-slate-900">{l.name}</div>
                  {l.meta && <div className="text-xs text-slate-500">{l.meta}</div>}
                </div>
                <span className="whitespace-nowrap text-base font-semibold tabular-nums">{l.quantity} бр.</span>
              </div>
              {cells.length > 0 && (
                <div className="ml-7 grid grid-cols-3 gap-1">
                  {cells.map(({ c, n }) => (
                    <span key={c.name} className={cn(
                      'flex min-w-0 items-baseline justify-between gap-1 rounded border px-1.5 py-0.5 text-xs',
                      c.warehouse ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-sky-100 bg-sky-50 text-sky-900',
                    )}>
                      <span className="truncate">{c.name}</span>
                      <span className="font-semibold tabular-nums">{n}</span>
                    </span>
                  ))}
                </div>
              )}
            </li>
          )
        })}
        <li className="flex justify-between px-3 py-2.5 text-sm font-semibold">
          <span>Общо</span><span className="tabular-nums">{lines.length} {lines.length === 1 ? 'продукт' : 'продукта'}, {units} бр.</span>
        </li>
      </ul>
    </div>
  )
}

/**
 * Who gets what, in one row: a box per store with its units and on how many
 * products, then Офис for the rest.
 */
export function StoreTotals({ split, className }: { split: SplitTable; className?: string }) {
  return (
    <ul className={cn('grid grid-cols-3 gap-1.5 sm:gap-2 lg:grid-cols-6', className)} data-testid="order-store-totals">
      {split.columns.map(c => (
        <li key={c.name} className={cn(
          'min-w-0 rounded-lg border px-2 py-1.5 sm:px-3 sm:py-2',
          c.warehouse ? 'border-slate-200 bg-slate-50' : 'border-sky-100 bg-sky-50/60',
        )}>
          <div className="truncate text-xs font-medium text-slate-600" title={c.name}>{c.name}{c.warehouse ? <span className="hidden sm:inline"> (остатък)</span> : ''}</div>
          <div className="text-base font-semibold tabular-nums text-slate-900 sm:text-lg">{c.units} <span className="text-xs font-normal text-slate-500 sm:text-sm">бр.</span></div>
          <div className="text-[11px] text-slate-500">{c.lines} {c.lines === 1 ? 'продукт' : 'продукта'}</div>
        </li>
      ))}
    </ul>
  )
}

/**
 * One line's split while it is folded: a small box per store that gets
 * anything, in the stores' order, then Офис with the rest (red when the
 * stores get more than the line has).
 */
export function PlanChips({ quantity, plan, stores, warehouseName }: {
  quantity: number
  plan: Record<string, number>
  stores: { id: string; name: string }[]
  warehouseName: string
}) {
  const shown = stores.filter(s => (plan[s.id] ?? 0) > 0)
  const rest = quantity - shown.reduce((n, s) => n + (plan[s.id] ?? 0), 0)
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid="plan-chips">
      {shown.length === 0 && <span className="text-slate-500">няма, всичко за {warehouseName}</span>}
      {shown.map(s => (
        <span key={s.id} className="rounded border border-sky-100 bg-sky-50 px-1.5 py-px text-sky-900">
          {s.name} <b className="tabular-nums">{plan[s.id]}</b>
        </span>
      ))}
      {shown.length > 0 && rest !== 0 && (
        <span className={cn('rounded border px-1.5 py-px', rest < 0 ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-slate-100 text-slate-600')}>
          {warehouseName} <b className="tabular-nums">{rest < 0 ? `−${-rest}` : rest}</b>
        </span>
      )}
    </span>
  )
}
