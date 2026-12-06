'use client'

import { cn } from '@/lib/utils'
import { PeriodDateInput } from '@/components/ui/period-date-input'
import { PRESETS, matchPreset, presetRange, type Range } from '@/lib/ceo/period'

/** The period for every report on „Развитие“: quick choices and from–to. */
export function PeriodBar({ range, today, onChange }: { range: Range; today: string; onChange: (r: Range) => void }) {
  const active = matchPreset(range, today)
  return (
    <div className="space-y-2 rounded-xl border bg-white p-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Период">
        {PRESETS.map(p => (
          <button key={p.key} type="button" aria-pressed={active === p.key}
            onClick={() => onChange(presetRange(p.key, today))}
            className={cn('h-9 rounded-md border px-3 text-sm',
              active === p.key ? 'border-primary bg-primary text-primary-foreground' : 'border-slate-200 text-slate-700 hover:bg-slate-50')}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <span>От</span>
        <PeriodDateInput value={range.from} onCommit={from => from && onChange({ ...range, from })} aria-label="От дата" className="w-[150px]" />
        <span>до</span>
        <PeriodDateInput value={range.to} onCommit={to => to && onChange({ ...range, to })} aria-label="До дата" className="w-[150px]" />
      </div>
    </div>
  )
}
