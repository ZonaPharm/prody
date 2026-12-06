'use client'

import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import {
  KIND_LABEL, isLive, monthDays, monthOf, monthTitle, overlaps, rangeText, shiftMonth, weekday, weekdayShort,
  type LeaveRow, type Person,
} from '@/lib/leave/leave'

/**
 * Who is off when, one month at a time. Computer: one row per person who is off
 * that month, a coloured bar over the days (green = approved, striped amber =
 * waiting). Phone: the same as a list by start day. Colleagues see names and
 * days only (the kind is shown to the person and the CEO).
 */
export function LeaveCalendar({ today, leaves, people, me }: {
  today: string
  leaves: LeaveRow[]
  people: Person[]
  me: string
}) {
  const [month, setMonth] = useState(monthOf(today))
  const days = monthDays(month)
  const first = days[0]
  const last = days[days.length - 1]
  const byId = new Map(people.map(p => [p.id, p]))
  const nameOf = (id: string | null) => (id && byId.get(id)?.name) || '—'
  const live = leaves.filter(l => isLive(l) && overlaps(l.start_date, l.end_date, first, last))
  const rows = [...new Set(live.map(l => l.user_id))]
    .map(id => ({ id, person: byId.get(id), leaves: live.filter(l => l.user_id === id) }))
    .sort((a, b) => (a.person?.store ?? 'яяя').localeCompare(b.person?.store ?? 'яяя', 'bg') || nameOf(a.id).localeCompare(nameOf(b.id), 'bg'))

  return (
    <section className="space-y-3" aria-labelledby="leave-cal">
      <SectionTitle
        count={live.length ? `${rows.length} ${rows.length === 1 ? 'човек' : 'души'}` : undefined}
        action={
          <span className="flex items-center gap-1">
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Предишен месец"><ChevronLeft /></Button>
            <span className="min-w-[8.5rem] text-center text-sm font-medium capitalize text-slate-800" data-testid="leave-month">{monthTitle(month)}</span>
            <Button type="button" variant="outline" size="icon" className="h-9 w-9" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Следващ месец"><ChevronRight /></Button>
          </span>
        }
      >
        <span id="leave-cal">Кой кога отсъства</span>
      </SectionTitle>

      {live.length === 0 ? (
        <Empty className="rounded-lg border">Никой не е в отпуск през {monthTitle(month)}.</Empty>
      ) : (
        <>
          {/* Computer: rows × days */}
          <div className="hidden overflow-x-auto rounded-lg border bg-white md:block">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 min-w-[10rem] bg-white px-2 py-1.5 text-left font-medium text-slate-600">Служител</th>
                  {days.map(d => (
                    <th key={d} className={cn('w-7 px-0 py-1 text-center font-normal',
                      weekday(d) >= 5 ? 'bg-slate-50 text-slate-400' : 'text-slate-600', d === today && 'bg-sky-50 font-semibold text-primary')}>
                      <div>{weekdayShort(d)}</div>
                      <div>{Number(d.slice(8))}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.id} className="border-t">
                    <th scope="row" className="sticky left-0 z-10 bg-white px-2 py-1.5 text-left font-normal">
                      <div className={cn('truncate text-sm text-slate-900', r.id === me && 'font-semibold')}>{nameOf(r.id)}</div>
                      {r.person?.store && <div className="truncate text-slate-500">{r.person.store}</div>}
                    </th>
                    {days.map(d => {
                      const l = r.leaves.find(x => x.start_date <= d && x.end_date >= d)
                      const title = l ? `${nameOf(r.id)}: ${rangeText(l.start_date, l.end_date, today)}${l.status === 'pending' ? ', чака одобрение' : ''}${l.substitute_id ? `, замества ${nameOf(l.substitute_id)}` : ''}` : undefined
                      return (
                        <td key={d} title={title} className={cn('h-9 px-0 py-1', weekday(d) >= 5 && 'bg-slate-50', d === today && 'bg-sky-50')}>
                          {l && (
                            <div className={cn('h-6',
                              l.start_date === d || d === first ? 'ml-0.5 rounded-l' : '',
                              l.end_date === d || d === last ? 'mr-0.5 rounded-r' : '',
                              l.status === 'approved' ? 'bg-emerald-500' : 'bg-[repeating-linear-gradient(45deg,#fbbf24_0,#fbbf24_4px,#fde68a_4px,#fde68a_8px)]')} />
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex flex-wrap gap-4 border-t px-3 py-2 text-xs text-slate-600">
              <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-emerald-500" />Одобрена</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded bg-[repeating-linear-gradient(45deg,#fbbf24_0,#fbbf24_4px,#fde68a_4px,#fde68a_8px)]" />Чака одобрение</span>
              <span>Задръжте мишката върху лентата, за да видите кой замества.</span>
            </div>
          </div>

          {/* Phone: a month calendar; tap a day to see who is off */}
          <PhoneMonth days={days} today={today} live={live} nameOf={nameOf} byId={byId} me={me} />
        </>
      )}
    </section>
  )
}

const WEEK = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'нд']

function PhoneMonth({ days, today, live, nameOf, byId, me }: {
  days: string[]
  today: string
  live: LeaveRow[]
  nameOf: (id: string | null) => string
  byId: Map<string, Person>
  me: string
}) {
  const offOn = (d: string) => live.filter(l => l.start_date <= d && l.end_date >= d)
  const firstBusy = days.find(d => offOn(d).length > 0) ?? days[0]
  const [picked, setPicked] = useState<string | null>(null)
  const day = picked && days.includes(picked) ? picked : days.includes(today) && offOn(today).length ? today : firstBusy
  const lead = weekday(days[0])
  const onDay = offOn(day)
  return (
    <div className="space-y-3 md:hidden">
      <div className="grid grid-cols-7 gap-0.5 rounded-lg border bg-white p-2 text-center">
        {WEEK.map((w, i) => <div key={w} className={cn('py-1 text-xs font-medium', i >= 5 ? 'text-slate-400' : 'text-slate-500')}>{w}</div>)}
        {Array.from({ length: lead }, (_, i) => <div key={`e${i}`} />)}
        {days.map(d => {
          const off = offOn(d)
          const approved = off.filter(l => l.status === 'approved').length
          const pending = off.length - approved
          return (
            <button key={d} type="button" onClick={() => setPicked(d)} aria-pressed={d === day}
              aria-label={`${Number(d.slice(8))}: ${off.length ? `в отпуск ${off.length}` : 'никой'}`}
              className={cn('flex h-12 flex-col items-center justify-start rounded-md pt-1 text-sm',
                d === day ? 'bg-primary text-primary-foreground' : off.length ? 'bg-amber-50 text-slate-900' : 'text-slate-700',
                weekday(d) >= 5 && d !== day && 'text-slate-400',
                d === today && d !== day && 'ring-1 ring-inset ring-primary/50')}>
              <span className="leading-tight">{Number(d.slice(8))}</span>
              <span className="mt-0.5 flex gap-0.5">
                {Array.from({ length: Math.min(approved, 3) }, (_, i) => <span key={`a${i}`} className="h-1.5 w-1.5 rounded-full bg-emerald-500" />)}
                {Array.from({ length: Math.min(pending, 3 - Math.min(approved, 3)) }, (_, i) => <span key={`p${i}`} className="h-1.5 w-1.5 rounded-full bg-amber-400" />)}
              </span>
            </button>
          )
        })}
      </div>
      <p className="flex flex-wrap gap-x-4 text-xs text-slate-600">
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />одобрена</span>
        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />чака одобрение</span>
        <span>Натиснете ден, за да видите кой отсъства.</span>
      </p>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-900">{rangeText(day, day, today)} {weekdayShort(day)}: {onDay.length ? `отсъстват ${onDay.length}` : 'никой не отсъства'}</p>
        <ul className="space-y-2">
          {onDay.map(l => <LeaveLine key={l.id} leave={l} nameOf={nameOf} today={today} store={byId.get(l.user_id)?.store ?? null} me={me} />)}
        </ul>
      </div>
    </div>
  )
}

export function LeaveLine({ leave: l, nameOf, today, store, me }: {
  leave: LeaveRow
  nameOf: (id: string | null) => string
  today: string
  store: string | null
  me: string
}) {
  return (
    <li className="flex items-start gap-3 rounded-lg border bg-white px-3 py-2.5">
      <span className={cn('mt-1 h-3 w-3 shrink-0 rounded-full', l.status === 'approved' ? 'bg-emerald-500' : 'bg-amber-400')} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm text-slate-900">
          <span className={cn(l.user_id === me && 'font-semibold')}>{nameOf(l.user_id)}</span>
          {store && <span className="text-slate-500"> · {store}</span>}
        </p>
        <p className="text-sm font-medium text-slate-800">
          {rangeText(l.start_date, l.end_date, today)}
          {l.status === 'pending' && <span className="font-normal text-amber-700"> · чака одобрение</span>}
          {l.kind && <span className="font-normal text-slate-500"> · {KIND_LABEL[l.kind]}</span>}
        </p>
        {l.substitute_id && <p className="text-xs text-slate-500">Замества: {nameOf(l.substitute_id)}</p>}
      </div>
    </li>
  )
}
