'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  isLive, isWorkDay, monthDays, monthOf, monthTitle, pickState, pickable, shiftMonth, weekday,
  type LeaveKind, type LeaveRow, type Person, type PickState, type SubstituteLink,
} from '@/lib/leave/leave'

const WEEK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд']

const WHY: Record<PickState, string> = {
  ok: '',
  past: 'Минал ден',
  own: 'Вече имате отпуска',
  nobody: 'Няма кой да ви замести',
}

/**
 * Picking the days of a leave on a calendar (Владимир, 2026-12-04): tap the
 * first day, then the last. Days nobody from the person's list can cover are
 * greyed out and cannot be tapped; once the first day is chosen, the last day
 * can go only as far as one substitute stays free. A small number under a day
 * says how many colleagues are already off then.
 */
export function LeaveDatePicker({ today, userId, kind, ceo, leaves, links, people, start, end, onChange }: {
  today: string
  userId: string
  kind: LeaveKind
  ceo: boolean
  leaves: LeaveRow[]
  links: SubstituteLink[]
  people: Person[]
  start: string
  end: string
  onChange: (start: string, end: string) => void
}) {
  const [month, setMonth] = useState(monthOf(start || today))
  // After the first tap we wait for the last day.
  const [waitingEnd, setWaitingEnd] = useState(false)
  const days = monthDays(month)
  const lead = weekday(days[0])
  const minMonth = kind === 'sick' || ceo ? shiftMonth(monthOf(today), -2) : monthOf(today)

  const stateOf = (day: string) => pickState({
    day, start: waitingEnd ? start : null, today, userId, kind, ceo, leaves, links, people,
  })

  function tap(day: string) {
    if (waitingEnd && start && day >= start) {
      onChange(start, day)
      setWaitingEnd(false)
    } else {
      onChange(day, day)
      setWaitingEnd(true)
    }
  }

  return (
    <div className="w-full max-w-sm rounded-lg border bg-white p-2 sm:p-3" data-testid="leave-picker">
      <div className="mb-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10" disabled={month <= minMonth}
          onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Предишен месец"><ChevronLeft /></Button>
        <span className="text-sm font-semibold capitalize text-slate-900">{monthTitle(month)}</span>
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10"
          onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Следващ месец"><ChevronRight /></Button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {WEEK.map((w, i) => <div key={w} className={cn('py-1 text-xs font-medium', i >= 5 ? 'text-slate-400' : 'text-slate-500')}>{w}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
        {days.map(d => {
          const st = stateOf(d)
          const can = pickable(st, kind, ceo)
          const inRange = !!start && !!end && d >= start && d <= end
          const edge = d === start || d === end
          const off = leaves.filter(l => isLive(l) && l.user_id !== userId && l.start_date <= d && l.end_date >= d).length
          const holiday = !isWorkDay(d) && weekday(d) < 5
          return (
            <button key={d} type="button" disabled={!can} onClick={() => tap(d)}
              title={!can ? WHY[st] : st === 'nobody' ? `${WHY.nobody} (може за болничен / от CEO)` : off ? `В отпуск: ${off}` : undefined}
              aria-label={`${Number(d.slice(8))} ${monthTitle(month)}${!can ? `, ${WHY[st]}` : ''}`}
              aria-pressed={inRange}
              data-state={st}
              className={cn('relative flex h-11 flex-col items-center justify-center rounded-md text-sm',
                !can && 'cursor-not-allowed text-slate-300 line-through decoration-slate-300',
                can && !inRange && 'text-slate-900 hover:bg-slate-100',
                can && st === 'nobody' && !inRange && 'bg-red-50 text-red-700',
                inRange && (edge ? 'bg-primary font-semibold text-primary-foreground' : 'bg-primary/15 text-slate-900'),
                d === today && !inRange && 'ring-1 ring-inset ring-primary/50',
                (weekday(d) >= 5 || holiday) && can && !inRange && 'text-slate-500')}>
              <span>{Number(d.slice(8))}</span>
              {off > 0 && (
                <span className={cn('absolute bottom-0.5 text-[10px] leading-none', inRange && edge ? 'text-primary-foreground/80' : 'text-amber-600')}>
                  {'•'.repeat(Math.min(off, 3))}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <div className="mt-2 space-y-0.5 px-1 text-xs text-slate-600">
        <p>{waitingEnd ? 'Сега натиснете последния ден.' : 'Натиснете първия ден, после последния.'}</p>
        <p className="flex flex-wrap gap-x-3">
          <span><span className="text-slate-300 line-through">12</span> няма кой да ви замести / заето</span>
          <span><span className="text-amber-600">•</span> колега в отпуск</span>
        </p>
      </div>
    </div>
  )
}
