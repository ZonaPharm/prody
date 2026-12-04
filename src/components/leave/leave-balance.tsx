import { cn } from '@/lib/utils'
import type { Balance } from '@/lib/leave/leave'

/** „Полагаеми 20 · взети 5 · чакат 3 · остават 12“ (работни дни платен отпуск). */
export function BalanceLine({ balance: b, className }: { balance: Balance; className?: string }) {
  if (b.allowance === null) {
    return <p className={cn('text-sm text-slate-500', className)}>{b.year}: полагаемите дни не са въведени{b.taken ? ` · взети ${b.taken}` : ''}{b.pending ? ` · чакат ${b.pending}` : ''}</p>
  }
  return (
    <p className={cn('flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-slate-700', className)} data-testid="leave-balance">
      <span>{b.year}: полагаеми <b>{b.allowance}</b></span>
      <span>взети <b>{b.taken}</b></span>
      {b.pending > 0 && <span>чакат <b>{b.pending}</b></span>}
      <span className={cn((b.left ?? 0) < 0 ? 'text-red-700' : 'text-emerald-700')}>остават <b>{b.left}</b></span>
    </p>
  )
}

/** The same as boxes, for „Моите отпуски“. */
export function BalanceBoxes({ balance: b }: { balance: Balance }) {
  const box = (label: string, value: number | string, tone = 'text-slate-900') => (
    <div className="rounded-lg border bg-white px-3 py-2">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn('text-xl font-semibold', tone)}>{value}</div>
    </div>
  )
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="leave-balance-boxes">
        {box(`Полагаеми ${b.year}`, b.allowance ?? '—')}
        {box('Взети', b.taken)}
        {box('Чакат одобрение', b.pending, b.pending ? 'text-amber-700' : 'text-slate-900')}
        {box('Остават', b.left ?? '—', b.left === null ? 'text-slate-400' : b.left < 0 ? 'text-red-700' : 'text-emerald-700')}
      </div>
      <p className="text-xs text-slate-500">Работни дни платен отпуск (пон–пет без празниците). Болничен и неплатен не се броят.{b.allowance === null ? ' Полагаемите дни ги въвежда CEO.' : ''}</p>
    </div>
  )
}
