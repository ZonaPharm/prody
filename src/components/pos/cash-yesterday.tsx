import Link from 'next/link'
import type { CashReport } from '@/lib/pos/cash-report-data'
import { differenceText } from '@/lib/pos/cash-close'
import { cn } from '@/lib/utils'

/**
 * One box on „Развитие“: yesterday's till counts in short. Only what is not right
 * is named; the rest is a number. The whole picture is on „Каса по дни“.
 */
export function CashYesterday({ report }: { report: CashReport | null }) {
  if (!report) return null
  const off = report.rows.filter(r => r.close && (Math.round(r.close.difference * 100) !== 0 || (r.cardDiff != null && Math.round(r.cardDiff * 100) !== 0)))
  const ok = report.rows.filter(r => r.close && !off.includes(r)).length
  const missing = report.rows.filter(r => r.missing).map(r => r.store)
  const good = off.length === 0 && missing.length === 0
  return (
    <section data-testid="cash-yesterday" className={cn('rounded-xl border p-3 text-sm', good ? 'bg-white' : 'border-amber-300 bg-amber-50')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Каса вчера</h2>
        <Link href="/cash-closes" className="text-sm text-blue-600 hover:underline">Каса по дни →</Link>
      </div>
      {report.rows.length === 0 ? (
        <p className="text-slate-600">Вчера няма продажби и затваряне на каса.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {ok > 0 && <li className="text-emerald-800">Точно: {ok === 1 ? '1 обект' : `${ok} обекта`}</li>}
          {off.map(r => (
            <li key={r.store_id} className={Math.round(r.close!.difference * 100) < 0 ? 'text-red-800' : 'text-amber-900'}>
              {r.store}: {differenceText(r.close!.difference).toLowerCase()}
              {r.cardDiff != null && Math.round(r.cardDiff * 100) !== 0 ? `; карта: ${differenceText(r.cardDiff).toLowerCase()}` : ''}
              {r.close!.note ? ` („${r.close!.note}“)` : ''}
            </li>
          ))}
          {missing.length > 0 && <li className="text-red-800">Не е затворена: {missing.join(', ')}</li>}
        </ul>
      )}
    </section>
  )
}
