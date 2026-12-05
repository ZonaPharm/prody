import { cn } from '@/lib/utils'
import type { Balance } from '@/lib/leave/leave'

/**
 * „Остават 12 от 20 дни за 2026“ with „взети 5 · предстоят 2 · чакат 3“ and a bar under it
 * (работни дни платен отпуск).
 */
export function BalanceCard({ balance: b }: { balance: Balance }) {
  if (b.allowance === null) {
    return (
      <div className="rounded-lg border bg-white px-4 py-3" data-testid="leave-balance">
        <p className="text-sm font-medium text-slate-800">Полагаемите дни за {b.year} още не са въведени.</p>
        <p className="text-xs text-slate-500">Въвежда ги CEO по уговорката.{b.taken ? ` Взети ${b.taken}.` : ''}{b.upcoming ? ` Предстоят ${b.upcoming}.` : ''}{b.pending ? ` Чакат ${b.pending}.` : ''}</p>
      </div>
    )
  }
  const total = Math.max(b.allowance, b.taken + b.upcoming + b.pending, 1)
  const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`
  const over = (b.left ?? 0) < 0
  return (
    <div className="rounded-lg border bg-white px-4 py-3" data-testid="leave-balance">
      <p className="text-sm text-slate-600">
        {over ? 'Надвишени с ' : 'Остават '}
        <b className={cn('text-2xl font-semibold', over ? 'text-red-700' : 'text-emerald-700')}>{Math.abs(b.left ?? 0)}</b>
        {' '}от {b.allowance} дни за {b.year}
      </p>
      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className="bg-slate-500" style={{ width: pct(b.taken) }} />
        <div className="bg-sky-500" style={{ width: pct(b.upcoming) }} />
        <div className="bg-amber-400" style={{ width: pct(b.pending) }} />
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
        <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-slate-500" />взети {b.taken}</span>
        {b.upcoming > 0 && <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-sky-500" />предстоят {b.upcoming}</span>}
        {b.pending > 0 && <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-400" />чакат {b.pending}</span>}
        <span>Работни дни платен отпуск. „Взети“ са изминалите, „предстоят“ са одобрените напред. Болничен и неплатен не се броят.</span>
      </p>
    </div>
  )
}
