'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, ArrowRight, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import {
  KIND_HINT, KIND_LABEL, LEAVE_KINDS, busyText, dayCount, daysWord, isLive, leaveBalance, leaveCheck, overlaps, rangeText, workDays,
  type Allowance, type LeaveKind, type LeaveRow, type Person, type SubstituteLink,
} from '@/lib/leave/leave'
import { LeaveDatePicker } from './leave-date-picker'
import { showNextStep } from '@/components/next-step/next-step'
import { afterLeaveAsked } from '@/lib/next-step/build'

const STEPS = ['Вид', 'Дни', 'Изпрати'] as const

/**
 * „Поискай отпуска“ one step at a time (Prody's rule: lead the person, one
 * obvious button): 1. what kind (the CEO also picks the person); 2. the days on
 * a calendar where days nobody can cover are greyed out; 3. a short summary —
 * who stands in, days left, who else is off — a note and „Поискай“.
 */
export function LeaveForm({ open, me, ceo, today, people, busy, links, mine, allowances, onClose }: {
  open: boolean
  me: string
  ceo: boolean
  today: string
  people: Person[]
  busy: LeaveRow[]
  links: SubstituteLink[]
  /** Leave with its kind (own; everyone's for the CEO), for the days left. */
  mine: LeaveRow[]
  allowances: Allowance[]
  onClose: () => void
}) {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [who, setWho] = useState(me)
  const [kind, setKind] = useState<LeaveKind>('paid')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const nameOf = (id: string | null) => people.find(p => p.id === id)?.name ?? '—'
  const forOther = who !== me
  // The CEO's own leave and leave the CEO enters are approved at once.
  const direct = ceo
  const datesOk = !!start && !!end && end >= start
  const check = useMemo(
    () => (datesOk ? leaveCheck({ userId: who, start, end, kind, leaves: busy, links, people }) : null),
    [datesOk, who, start, end, kind, busy, links, people],
  )
  const othersOff = useMemo(
    () => (datesOk ? busy.filter(l => isLive(l) && l.user_id !== who && overlaps(l.start_date, l.end_date, start, end)) : []),
    [datesOk, busy, who, start, end],
  )
  const daysOk = datesOk && !!check && !check.ownOverlap && (check.allowed || ceo)

  function close() {
    setStep(0); setWho(me); setKind('paid'); setStart(''); setEnd(''); setNote(''); setError(null)
    onClose()
  }

  async function send() {
    setSending(true)
    setError(null)
    try {
      const res = await fetch('/api/leave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, start, end, note: note.trim() || null, user_id: forOther ? who : null }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Не мина. Опитайте пак.')
        if (res.status === 409) router.refresh()
        return
      }
      showNextStep(afterLeaveAsked({ forOther: forOther ? nameOf(who) : null, byCeo: direct }))
      close()
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSending(false)
    }
  }

  const you = forOther ? nameOf(who) : null
  return (
    <Dialog open={open} onOpenChange={o => { if (!o) close() }}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-md" data-testid="leave-form">
        <div className="border-b px-5 pb-3 pt-5">
          <DialogTitle className="pr-6 text-lg">{forOther ? `Отпуска за ${nameOf(who)}` : ceo ? 'Нова отпуска' : 'Поискай отпуска'}</DialogTitle>
          <ol className="mt-3 flex gap-1.5" aria-label="Стъпки">
            {STEPS.map((s, i) => (
              <li key={s} className="flex-1">
                <div className={cn('h-1.5 rounded-full', i <= step ? 'bg-primary' : 'bg-slate-200')} />
                <div className={cn('mt-1 text-xs', i === step ? 'font-semibold text-slate-900' : 'text-slate-500')}>{i + 1}. {s}</div>
              </li>
            ))}
          </ol>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          {step === 0 && (
            <div className="space-y-3">
              {ceo && (
                <label className="block space-y-1">
                  <span className="text-sm font-medium text-slate-700">За кого</span>
                  <select className="h-11 w-full rounded-md border border-input bg-white px-2 text-sm" value={who}
                    onChange={e => { setWho(e.target.value); setStart(''); setEnd('') }} data-testid="leave-who">
                    <option value={me}>За мен</option>
                    {people.filter(p => p.id !== me).map(p => (
                      <option key={p.id} value={p.id}>{p.name}{p.store ? ` · ${p.store}` : ''}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="space-y-2" role="radiogroup" aria-label="Вид отпуск">
                {LEAVE_KINDS.map(k => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k}
                    onClick={() => { setKind(k); setStart(''); setEnd('') }}
                    className={cn('flex w-full items-start gap-3 rounded-lg border px-3 py-3 text-left',
                      kind === k ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-white hover:bg-slate-50')}>
                    <span className={cn('mt-0.5 h-4 w-4 shrink-0 rounded-full border-2', kind === k ? 'border-primary bg-primary shadow-[inset_0_0_0_2px_white]' : 'border-slate-300')} />
                    <span>
                      <span className="block text-sm font-semibold text-slate-900">{KIND_LABEL[k]}</span>
                      <span className="block text-sm text-slate-600">{KIND_HINT[k]}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <LeaveDatePicker key={`${who}-${kind}`} today={today} userId={who} kind={kind} ceo={ceo} leaves={busy} links={links} people={people}
                start={start} end={end} onChange={(a, b) => { setStart(a); setEnd(b) }} />
              {datesOk && check && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold text-slate-900" data-testid="leave-range">
                    {rangeText(start, end, today)} · {daysWord(dayCount(start, end))}
                    <span className="font-normal text-slate-600"> ({workWord(workDays(start, end))})</span>
                  </p>
                  <SubstituteNote check={check} kind={kind} ceo={ceo} you={you} nameOf={nameOf} today={today} />
                </div>
              )}
            </div>
          )}

          {step === 2 && datesOk && check && (
            <div className="space-y-4">
              <dl className="divide-y rounded-lg border text-sm">
                <Row label="Вид">{KIND_LABEL[kind]}</Row>
                <Row label="Дни">{rangeText(start, end, today)} · {workWord(workDays(start, end))}</Row>
                <Row label="Замества">{check.pick ? `${check.pick.name}${check.pick.store ? ` (${check.pick.store})` : ''}` : <span className="text-slate-500">никой</span>}</Row>
                {kind === 'paid' && <DaysLeftRow who={who} start={start} end={end} mine={mine} allowances={allowances} today={today} />}
                {othersOff.length > 0 && (
                  <Row label="Отсъстват още">
                    {othersOff.map(l => <span key={l.id} className="block">{nameOf(l.user_id)} · {rangeText(l.start_date, l.end_date, today)}</span>)}
                  </Row>
                )}
              </dl>
              <label className="block space-y-1">
                <span className="text-sm font-medium text-slate-700">Бележка (по избор)</span>
                <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2}
                  placeholder={kind === 'sick' ? 'Например: номер на болничния' : 'Например: море'} />
              </label>
              <p className="text-sm text-slate-600">
                {direct ? 'Записва се одобрена веднага.' : 'CEO ще я одобри или откаже. Ще го видите в „Задачи“.'}
              </p>
              {error && <Note tone="danger">{error}</Note>}
            </div>
          )}
        </div>

        <div className="flex gap-2 border-t px-5 py-3">
          {step > 0 && (
            <Button type="button" variant="outline" className="h-11 gap-1.5" onClick={() => setStep(step - 1)}><ArrowLeft />Назад</Button>
          )}
          {step < 2 ? (
            <Button type="button" className="h-11 flex-1 gap-1.5" disabled={step === 1 && !daysOk} onClick={() => setStep(step + 1)} data-testid="leave-next">
              {step === 1 && !datesOk ? 'Изберете дните' : step === 1 && !daysOk ? 'Изберете други дни' : <>Напред<ArrowRight /></>}
            </Button>
          ) : (
            <Button type="button" className="h-11 flex-1 gap-2" disabled={sending} onClick={send} data-testid="leave-send">
              <Send />{direct ? 'Запиши отпуската' : 'Поискай'}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function workWord(n: number): string {
  return n === 1 ? '1 работен ден' : `${n} работни дни`
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 px-3 py-2">
      <dt className="w-28 shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 flex-1 text-slate-900">{children}</dd>
    </div>
  )
}

function SubstituteNote({ check, kind, ceo, you, nameOf, today }: {
  check: ReturnType<typeof leaveCheck>
  kind: LeaveKind
  ceo: boolean
  you: string | null
  nameOf: (id: string | null) => string
  today: string
}) {
  if (check.ownOverlap) {
    return <Note tone="danger" small>{you ? `${you} вече има` : 'Вече имате'} отпуска {rangeText(check.ownOverlap.start_date, check.ownOverlap.end_date, today)}.</Note>
  }
  if (!check.needed) return <Note small>Без заместник: {you ? `${you} няма` : 'нямате'} зададен заместник.</Note>
  if (check.pick) {
    return <Note tone="success" small>{you ? `${you} ще бъде заместен от` : 'Ще ви замести'} <b>{check.pick.name}</b>{check.pick.store ? ` (${check.pick.store})` : ''}.</Note>
  }
  return (
    <Note tone={kind === 'sick' || ceo ? 'warn' : 'danger'} small>
      <span className="font-medium">Няма кой да {you ? 'го' : 'ви'} замести: </span>
      {check.states.map(s => `${s.person.name} ${s.busy ? busyText(s.busy, nameOf, today) : ''}`).join('; ')}.
      {kind === 'sick' ? ' Болничният влиза и така.' : ceo ? ' Можете да я запишете и да изберете заместник после.' : ''}
    </Note>
  )
}

function DaysLeftRow({ who, start, end, mine, allowances, today }: { who: string; start: string; end: string; mine: LeaveRow[]; allowances: Allowance[]; today: string }) {
  const years = [...new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])]
  return (
    <Row label="Ще останат">
      {years.map(y => {
        const b = leaveBalance(who, y, mine, allowances, today)
        if (b.left === null) return <span key={y} className="block text-slate-500">{y}: полагаемите не са въведени</span>
        const after = b.left - workDays(start, end, y)
        return (
          <span key={y} className={cn('block', after < 0 && 'text-red-700')}>
            {after} от {b.allowance} дни за {y}{after < 0 ? ' (повече от полагаемите)' : ''}
          </span>
        )
      })}
    </Row>
  )
}
