'use client'

import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Note } from '@/components/ui/text'
import { sofiaTime } from '@/lib/date-utils'
import { zCanRun, type ZStep } from '@/lib/pos/z-step'

/**
 * The box under „Z отчет“ in „Касов апарат“: first „Преброй касата“, and only
 * after a count made after the last sale „Пусни Z отчет“ (src/lib/pos/z-step.ts).
 * `step` null: the till has no store chosen, the Z report runs as before.
 */
export function ZStepPanel({ step, busy, disabled, onCount, onRun, onCancel }: {
  step: ZStep | null
  busy: boolean
  disabled: boolean
  onCount: () => void
  onRun: () => void
  onCancel: () => void
}) {
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="z-step">
      {step?.phase === 'checking' && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Проверка дали касата е преброена…</p>
      )}

      {step?.phase === 'count' && (
        <>
          <p className="text-sm font-medium">Първо пребройте касата.</p>
          <p className="text-sm">
            {step.stale
              ? 'След последното броене има продажба или движение на пари. Пребройте пак, за да се види дали липсва нещо от отчетеното.'
              : 'Преди Z отчета пребройте парите в касата. Prody веднага казва дали липсва нещо от отчетеното.'}
          </p>
          <div className="flex gap-2">
            <Button className="h-11 flex-1" onClick={onCount} data-testid="z-count">Преброй касата</Button>
            <Button variant="outline" className="h-11" onClick={onCancel}>Отказ</Button>
          </div>
        </>
      )}

      {zCanRun(step) && (
        <>
          {step?.phase === 'ready' && (
            <Note tone={step.text === 'Точно' ? 'success' : 'warn'} small>
              Касата е преброена в {sofiaTime(step.at)}: <b>{step.text}</b>.
            </Note>
          )}
          {step?.phase === 'offline' && (
            <Note tone="warn" small>Няма връзка с Prody и касата не може да се преброи тук. Пуснете Z отчета, а парите пребройте, когато интернетът се върне.</Note>
          )}
          <p className="text-sm">Z отчетът приключва деня в касовия апарат. Пуска се веднъж, в края на деня, след последната продажба.</p>
          <div className="flex gap-2">
            <Button className="h-11 flex-1" disabled={disabled} onClick={onRun} data-testid="z-run">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Пусни Z отчет'}</Button>
            <Button variant="outline" className="h-11" disabled={disabled} onClick={onCancel}>Отказ</Button>
          </div>
        </>
      )}
    </div>
  )
}
