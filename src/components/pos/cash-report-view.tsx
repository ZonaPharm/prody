import type { ReportDay, ReportSummary } from '@/lib/pos/cash-report'
import { differenceText, handedOver } from '@/lib/pos/cash-close'
import { euroBg } from '@/lib/pos/change'
import { sofiaTime } from '@/lib/date-utils'
import { Empty } from '@/components/ui/text'
import { cn } from '@/lib/utils'

function dayTitle(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia', weekday: 'short', day: 'numeric', month: 'long' })
}

function tone(diff: number | null | undefined): string {
  if (diff == null) return 'bg-slate-100 text-slate-700'
  const c = Math.round(diff * 100)
  return c === 0 ? 'bg-emerald-100 text-emerald-800' : c < 0 ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'
}

/** „Каса по дни“: a summary, then per day each store — one line, the details on a tap. */
export function CashReportView({ rows, summary, names }: { rows: ReportDay[]; summary: ReportSummary; names: Record<string, string> }) {
  if (rows.length === 0) return <Empty>Няма затваряне на каса за този период.</Empty>
  const days = [...new Set(rows.map(r => r.day))]
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid="cash-report-summary">
        <Tile label="Липсващи пари за периода" value={summary.closed ? euroBg(summary.short) : '—'} sub={summary.over ? `и ${euroBg(summary.over)} в повече` : undefined} className={summary.short ? 'bg-red-50 text-red-900' : summary.over ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'} />
        <Tile label="Дни с разлика" value={String(summary.daysWithDifference)} className={summary.daysWithDifference ? 'bg-amber-50 text-amber-900' : 'bg-slate-50'} />
        <Tile label="Продавано, но касата не е затворена" value={String(summary.missing)} className={summary.missing ? 'bg-red-50 text-red-900' : 'bg-slate-50'} />
      </div>
      {days.map(day => (
        <section key={day} className="space-y-1.5">
          <h2 className="text-sm font-semibold text-slate-700 first-letter:uppercase">{dayTitle(day)}</h2>
          <ul className="divide-y rounded-lg border bg-white">
            {rows.filter(r => r.day === day).map(r => <StoreDay key={r.store_id} r={r} names={names} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

function Tile({ label, value, sub, className }: { label: string; value: string; sub?: string; className?: string }) {
  return (
    <div className={cn('rounded-lg border px-3 py-2', className)}>
      <p className="text-xs">{label}</p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      {sub && <p className="text-xs tabular-nums">{sub}</p>}
    </div>
  )
}

function StoreDay({ r, names }: { r: ReportDay; names: Record<string, string> }) {
  const c = r.close
  if (!c) {
    return (
      <li className="flex flex-wrap items-center gap-2 px-3 py-2.5" data-testid="cash-report-row">
        <span className="min-w-0 flex-1 font-medium">{r.store}</span>
        <span className="rounded px-2 py-0.5 text-sm font-medium bg-red-100 text-red-800">Касата не е затворена</span>
      </li>
    )
  }
  return (
    <li data-testid="cash-report-row">
      <details className="group">
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 hover:bg-slate-50">
          <span className="min-w-0 flex-1 font-medium">{r.store}</span>
          <span className={cn('rounded px-2 py-0.5 text-sm font-semibold tabular-nums', tone(c.difference))}>{differenceText(c.difference)}</span>
          {r.cardDiff != null && (
            <span className={cn('rounded px-2 py-0.5 text-xs font-medium tabular-nums', tone(r.cardDiff))}>Карта: {differenceText(r.cardDiff)}</span>
          )}
          <span className="w-full text-xs text-muted-foreground sm:w-auto">
            {names[c.created_by] ?? '—'}, {sofiaTime(c.created_at)}{r.counts.length > 1 ? ` · броено ${r.counts.length} пъти` : ''}
          </span>
          {c.note && <span className="w-full truncate text-xs italic text-slate-600">„{c.note}“</span>}
        </summary>
        <div className="space-y-3 border-t bg-slate-50/60 px-3 py-3 text-sm">
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 tabular-nums sm:max-w-sm">
            {c.has_device
              ? <><dt>Внесени с касовия апарат</dt><dd className="text-right">{euroBg(c.deposits)}</dd></>
              : <><dt>Разменни сутринта</dt><dd className="text-right">{euroBg(c.opening)}</dd></>}
            <dt>+ Продажби в брой</dt><dd className="text-right">{euroBg(c.cash_sales)}</dd>
            <dt>− Върнати пари (сторно)</dt><dd className="text-right">{euroBg(c.refunds)}</dd>
            <dt>− Изнесени</dt><dd className="text-right">{euroBg(c.withdrawals)}</dd>
            <dt className="border-t pt-0.5 font-semibold">= Трябва да има</dt><dd className="border-t pt-0.5 text-right font-semibold">{euroBg(c.expected)}</dd>
            <dt>Преброени</dt><dd className="text-right">{euroBg(c.counted)}</dd>
            <dt>Оставени за утре</dt><dd className="text-right">{euroBg(c.left_for_tomorrow)}</dd>
            <dt>Предадени</dt><dd className="text-right">{euroBg(handedOver(c.counted, c.left_for_tomorrow))}</dd>
            <dt className="pt-2">Карта по Prody</dt><dd className="pt-2 text-right">{euroBg(c.card_sales)}</dd>
            <dt>Карта по терминала</dt><dd className="text-right">{c.card_terminal == null ? 'не е въведена' : euroBg(c.card_terminal)}</dd>
          </dl>
          {r.counts.length > 1 && (
            <div>
              <p className="mb-1 font-medium">Всички броения този ден</p>
              <ul className="space-y-0.5 text-xs">
                {r.counts.map(x => (
                  <li key={x.id} className="tabular-nums">
                    {sofiaTime(x.created_at)} · {names[x.created_by] ?? '—'} · преброени {euroBg(x.counted)} · {differenceText(x.difference)}{x.note ? ` · „${x.note}“` : ''}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </li>
  )
}
