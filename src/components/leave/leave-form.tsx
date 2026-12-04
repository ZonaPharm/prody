'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Send, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LeaveDatePicker } from './leave-date-picker'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import {
  KIND_HINT, KIND_LABEL, LEAVE_KINDS, busyText, dayCount, daysWord, isLive, leaveBalance, leaveCheck, overlaps, rangeText, workDays,
  type Allowance, type LeaveKind, type LeaveRow, type Person, type SubstituteLink,
} from '@/lib/leave/leave'

/**
 * „Поискай отпуска“ in three steps (the app leads the person, Владимир's rule):
 *  1. what kind and which days;
 *  2. who stands in and who else is off then — or why it cannot be sent;
 *  3. a note and „Поискай“.
 * The CEO may choose the person (enters it for them; approved at once).
 */
export function LeaveForm({ me, ceo, today, people, busy, links, mine, allowances, onClose }: {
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
  const [who, setWho] = useState(me)
  const [kind, setKind] = useState<LeaveKind>('paid')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const nameOf = (id: string | null) => people.find(p => p.id === id)?.name ?? '—'
  const datesOk = !!start && !!end && end >= start
  const check = useMemo(
    () => (datesOk ? leaveCheck({ userId: who, start, end, kind, leaves: busy, links, people }) : null),
    [datesOk, who, start, end, kind, busy, links, people],
  )
  const othersOff = useMemo(
    () => (datesOk ? busy.filter(l => isLive(l) && l.user_id !== who && overlaps(l.start_date, l.end_date, start, end)) : []),
    [datesOk, busy, who, start, end],
  )
  const pastStart = datesOk && start < today && kind !== 'sick' && !ceo
  const forOther = who !== me
  // The CEO may enter it anyway (sees it without a substitute and can choose one later).
  const blocked = !datesOk || pastStart || !!check?.ownOverlap || (!check?.allowed && !ceo)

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
      onClose()
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSending(false)
    }
  }

  const iAmCeoAndMine = ceo && !forOther
  return (
    <section className="space-y-5 rounded-lg border bg-white p-4 shadow-sm sm:p-5" aria-labelledby="leave-form-title">
      <div className="flex items-start justify-between gap-3">
        <h2 id="leave-form-title" className="text-lg font-semibold text-slate-900">
          {forOther ? `Отпуска за ${nameOf(who)}` : 'Поискай отпуска'}
        </h2>
        <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Затвори"><X /></Button>
      </div>

      {ceo && (
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">За кого</span>
          <select className="h-11 w-full rounded-md border border-input bg-white px-2 text-sm sm:max-w-sm" value={who}
            onChange={e => setWho(e.target.value)} data-testid="leave-who">
            <option value={me}>За мен</option>
            {people.filter(p => p.id !== me).map(p => (
              <option key={p.id} value={p.id}>{p.name}{p.store ? ` · ${p.store}` : ''}</option>
            ))}
          </select>
        </label>
      )}

      <Step n={1} title="Какъв отпуск и кои дни">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Вид">
          {LEAVE_KINDS.map(k => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
              className={cn('h-11 rounded-full border px-4 text-sm font-medium',
                kind === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-white text-slate-800 hover:bg-slate-50')}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-600">{KIND_HINT[kind]}</p>
        <LeaveDatePicker key={`${who}-${kind}`} today={today} userId={who} kind={kind} ceo={ceo} leaves={busy} links={links} people={people}
          start={start} end={end} onChange={(a, b) => { setStart(a); setEnd(b) }} />
        {datesOk && (
          <p className="text-sm font-medium text-slate-800" data-testid="leave-range">
            {rangeText(start, end, today)} · {daysWord(dayCount(start, end))}, от тях {workWord(workDays(start, end))}
          </p>
        )}
        {datesOk && kind === 'paid' && <BalanceAfter who={who} start={start} end={end} mine={mine} allowances={allowances} forOther={forOther} />}
        {pastStart && <Note tone="warn">Платен и неплатен отпуск не може да започва в миналото. За минали дни изберете „Болничен“.</Note>}
      </Step>

      <Step n={2} title="Кой ще ви замести" muted={!datesOk}>
        {!datesOk ? (
          <Hint>Първо изберете дните.</Hint>
        ) : check?.ownOverlap ? (
          <Note tone="danger">
            {forOther ? 'Има' : 'Вече имате'} отпуска {rangeText(check.ownOverlap.start_date, check.ownOverlap.end_date, today)} в някой от тези дни.
          </Note>
        ) : !check?.needed ? (
          <Note>{forOther ? 'Няма зададен заместник.' : 'Нямате зададен заместник.'} {iAmCeoAndMine ? '' : 'CEO ще реши дали някой да замества.'}</Note>
        ) : check.pick ? (
          <Note tone="success" >
            Ще {forOther ? 'го' : 'ви'} замести <b>{check.pick.name}</b>{check.pick.store ? ` (${check.pick.store})` : ''}.
          </Note>
        ) : (
          <Note tone={kind === 'sick' || ceo ? 'warn' : 'danger'}>
            <p className="font-medium">Няма кой да {forOther ? 'го' : 'ви'} замести в тези дни.</p>
            <ul className="mt-1 list-disc pl-5">
              {check.states.map(s => <li key={s.person.id}>{s.person.name} — {s.busy ? busyText(s.busy, nameOf, today) : 'свободен'}</li>)}
            </ul>
            <p className="mt-1">
              {kind === 'sick' ? 'Болничният влиза и така: CEO ще намери кой да замества.'
                : ceo ? 'Като CEO можете да я запишете и да изберете заместник после.'
                : 'Изберете други дни или говорете с колегите.'}
            </p>
          </Note>
        )}
        {datesOk && othersOff.length > 0 && (
          <div className="text-sm text-slate-700">
            <p className="font-medium">Тогава отсъстват още:</p>
            <ul className="mt-1 space-y-0.5">
              {othersOff.map(l => (
                <li key={l.id}>{nameOf(l.user_id)} · {rangeText(l.start_date, l.end_date, today)}{l.status === 'pending' ? ' (чака одобрение)' : ''}</li>
              ))}
            </ul>
          </div>
        )}
        {datesOk && othersOff.length === 0 && check && !check.ownOverlap && <p className="text-sm text-slate-600">Никой друг не отсъства в тези дни.</p>}
      </Step>

      <Step n={3} title={iAmCeoAndMine || forOther ? 'Запиши' : 'Изпрати за одобрение'} muted={blocked}>
        <label className="block space-y-1">
          <span className="text-sm font-medium text-slate-700">Бележка (по избор)</span>
          <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2}
            placeholder={kind === 'sick' ? 'Например: номер на болничния' : 'Например: море, сватба'} />
        </label>
        {error && <Note tone="danger">{error}</Note>}
        <Button type="button" className="h-11 w-full gap-2 sm:w-auto" disabled={blocked || sending} onClick={send} data-testid="leave-send">
          <Send />{iAmCeoAndMine || forOther ? 'Запиши отпуската' : 'Поискай'}
        </Button>
        {blocked && datesOk && !pastStart && !check?.ownOverlap && <p className="text-sm text-slate-600">Бутонът ще светне, когато има кой да ви замести.</p>}
        {!blocked && !iAmCeoAndMine && !forOther && <p className="text-sm text-slate-600">CEO ще я одобри или откаже. Ще го видите в „Задачи“.</p>}
        {!blocked && (iAmCeoAndMine || forOther) && <p className="text-sm text-slate-600">Записва се одобрена веднага.</p>}
      </Step>
    </section>
  )
}

function workWord(n: number): string {
  return n === 1 ? '1 работен ден' : `${n} работни дни`
}

/** „Ще ви останат 8 от 20 дни за 2026“ — only for „Платен отпуск“. */
function BalanceAfter({ who, start, end, mine, allowances, forOther }: {
  who: string; start: string; end: string; mine: LeaveRow[]; allowances: Allowance[]; forOther: boolean
}) {
  const years = [...new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])]
  return (
    <div className="space-y-1">
      {years.map(y => {
        const b = leaveBalance(who, y, mine, allowances)
        const asked = workDays(start, end, y)
        if (b.left === null) return <p key={y} className="text-sm text-slate-600">Полагаемите дни за {y} не са въведени — CEO ги въвежда.</p>
        const after = b.left - asked
        return (
          <Note key={y} tone={after < 0 ? 'warn' : 'info'} small>
            {y}: полагаеми {b.allowance}, взети {b.taken}{b.pending ? `, чакат ${b.pending}` : ''}.{' '}
            {after < 0
              ? `Тази отпуска е с ${-after} дни повече от оставащите.`
              : `След тази ще ${forOther ? 'му' : 'ви'} останат ${after}.`}
          </Note>
        )
      })}
    </div>
  )
}

function Step({ n, title, muted, children }: { n: number; title: string; muted?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn('flex gap-3', muted && 'opacity-60')}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{n}</span>
      <div className="min-w-0 flex-1 space-y-2">
        <h3 className="pt-0.5 text-base font-semibold text-slate-900">{title}</h3>
        {children}
      </div>
    </div>
  )
}
