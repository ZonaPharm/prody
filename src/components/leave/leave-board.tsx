'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { KIND_LABEL, STATUS_LABEL, dayCount, daysWord, leaveBalance, rangeText, workDays, type LeaveRow } from '@/lib/leave/leave'
import { BalanceBoxes } from './leave-balance'
import type { LeaveData } from '@/lib/leave/data'
import { LeaveForm } from './leave-form'
import { LeaveCalendar } from './leave-calendar'
import { LeaveApprovals } from './leave-approvals'
import { LeaveSubstitutes } from './leave-substitutes'

/**
 * „Отпуски“ — the same screen for everybody, more for the CEO:
 *  - CEO: what waits for approval first (one tap), then the rest;
 *  - „Поискай отпуска“ (three steps);
 *  - my own leave, with „Отмени“;
 *  - who is off when (calendar);
 *  - CEO: who may stand in for whom.
 */
export function LeaveBoard({ data, me, ceo, missing }: { data: LeaveData; me: string; ceo: boolean; missing?: boolean }) {
  const [asking, setAsking] = useState(false)
  const { today, people, leaves, links, busy, allowances } = data
  const byId = new Map(people.map(p => [p.id, p]))
  const nameOf = (id: string | null) => (id && byId.get(id)?.name) || '—'
  const waiting = ceo ? leaves.filter(l => l.status === 'pending' && l.user_id !== me) : []
  const mine = leaves
    .filter(l => l.user_id === me && (l.end_date >= today || l.status === 'approved' || l.status === 'pending'))
    .sort((a, b) => b.start_date.localeCompare(a.start_date))

  return (
    <div className="space-y-8">
      <PageHeader
        title="Отпуски"
        intro={ceo ? 'Одобрете молбите, вижте кой кога отсъства и кой кого замества.' : 'Поискайте отпуска и вижте кога отсъстват колегите, за да не се застъпвате.'}
        actions={!asking && !missing ? (
          <Button type="button" className="h-11 gap-2" onClick={() => setAsking(true)} data-testid="leave-ask">
            <CalendarPlus />{ceo ? 'Нова отпуска' : 'Поискай отпуска'}
          </Button>
        ) : undefined}
      />

      {missing && <Note tone="warn">Отпуските още не са включени в базата. Ще се появят след обновяването.</Note>}

      {waiting.length > 0 && <LeaveApprovals today={today} waiting={waiting} busy={busy} links={links} people={people} leaves={leaves} allowances={allowances} />}

      {asking && <LeaveForm me={me} ceo={ceo} today={today} people={people} busy={busy} links={links} mine={leaves} allowances={allowances} onClose={() => setAsking(false)} />}

      <section className="space-y-3" aria-labelledby="leave-mine">
        <SectionTitle><span id="leave-mine">Моите отпуски</span></SectionTitle>
        <BalanceBoxes balance={leaveBalance(me, Number(today.slice(0, 4)), leaves, allowances)} />
        {mine.length === 0 ? (
          <Empty className="rounded-lg border">
            Нямате отпуски напред. {!asking && !missing && <>Натиснете „{ceo ? 'Нова отпуска' : 'Поискай отпуска'}“ горе.</>}
          </Empty>
        ) : (
          <ul className="space-y-2">
            {mine.map(l => <MyLeave key={l.id} leave={l} today={today} nameOf={nameOf} ceo={ceo} />)}
          </ul>
        )}
      </section>

      <LeaveCalendar today={today} leaves={leaves} people={people} me={me} />

      {ceo && <LeaveSubstitutes people={people} links={links} leaves={leaves} allowances={allowances} year={Number(today.slice(0, 4))} />}
    </div>
  )
}

const STATUS_TONE: Record<LeaveRow['status'], string> = {
  pending: 'bg-amber-100 text-amber-900',
  approved: 'bg-emerald-100 text-emerald-800',
  refused: 'bg-red-100 text-red-800',
  cancelled: 'bg-slate-100 text-slate-600',
}

function MyLeave({ leave: l, today, nameOf, ceo }: { leave: LeaveRow; today: string; nameOf: (id: string | null) => string; ceo: boolean }) {
  const router = useRouter()
  const [confirming, setConfirming] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canCancel = (l.status === 'pending' || l.status === 'approved') && (ceo || l.end_date >= today)

  async function cancel() {
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/leave/${l.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error || 'Не мина. Опитайте пак.')
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSending(false)
    }
  }

  return (
    <li className="rounded-lg border bg-white px-3 py-2.5" data-testid="leave-mine">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">
            {rangeText(l.start_date, l.end_date, today)} · {daysWord(dayCount(l.start_date, l.end_date))}
            {l.kind && <span className="font-normal text-slate-500"> · {KIND_LABEL[l.kind]}</span>}
          </p>
          {l.kind === 'paid' && <p className="text-xs text-slate-500">{workDays(l.start_date, l.end_date)} работни дни</p>}
          {l.status === 'approved' && <p className="text-sm text-slate-600">{l.substitute_id ? `Замества ви ${nameOf(l.substitute_id)}` : 'Без заместник'}</p>}
          {l.status === 'pending' && <p className="text-sm text-slate-600">{l.substitute_id ? `Предложен заместник: ${nameOf(l.substitute_id)}` : 'Без заместник'}</p>}
          {l.status === 'refused' && l.refuse_reason && <p className="text-sm text-red-700">Причина: {l.refuse_reason}</p>}
          {l.note && <p className="text-xs text-slate-500">„{l.note}“</p>}
        </div>
        <span className={cn('rounded-full px-2.5 py-1 text-xs font-medium', STATUS_TONE[l.status])}>{STATUS_LABEL[l.status]}</span>
      </div>
      {canCancel && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-sm text-slate-700">Да отменя ли отпуската?</span>
              <Button type="button" variant="destructive" size="sm" className="h-10" disabled={sending} onClick={cancel}>Да, отмени</Button>
              <Button type="button" variant="ghost" size="sm" className="h-10" onClick={() => setConfirming(false)}>Не</Button>
            </>
          ) : (
            <Button type="button" variant="ghost" size="sm" className="h-10 text-slate-600" onClick={() => setConfirming(true)}>Отмени отпуската</Button>
          )}
        </div>
      )}
      {error && <Note tone="danger" small className="mt-2">{error}</Note>}
    </li>
  )
}
