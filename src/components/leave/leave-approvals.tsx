'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Note, SectionTitle } from '@/components/ui/text'
import { BalanceLine } from './leave-balance'
import {
  KIND_LABEL, busyText, dayCount, daysWord, leaveBalance, rangeText, substituteOptions, workDays,
  type Allowance, type LeaveRow, type Person, type SubstituteLink,
} from '@/lib/leave/leave'

/**
 * CEO: every leave waiting, with the substitute already chosen (the first free
 * one from the person's list) — one tap on „Одобри“. The choice can be changed
 * to anyone free; who is busy is listed with the reason and cannot be chosen.
 */
export function LeaveApprovals({ today, waiting, busy, links, people, leaves, allowances }: {
  today: string
  waiting: LeaveRow[]
  /** Everyone's leave with the kind, and the agreed days: the person's days left. */
  leaves: LeaveRow[]
  allowances: Allowance[]
  busy: LeaveRow[]
  links: SubstituteLink[]
  people: Person[]
}) {
  return (
    <section className="space-y-3" aria-labelledby="leave-waiting">
      <SectionTitle count={`${waiting.length}`}><span id="leave-waiting">Чакат одобрение</span></SectionTitle>
      <ul className="grid gap-3 lg:grid-cols-2">
        {waiting.map(l => <ApprovalCard key={l.id} leave={l} today={today} busy={busy} links={links} people={people} leaves={leaves} allowances={allowances} />)}
      </ul>
    </section>
  )
}

function ApprovalCard({ leave: l, today, busy, links, people, leaves, allowances }: {
  leave: LeaveRow
  leaves: LeaveRow[]
  allowances: Allowance[]
  today: string
  busy: LeaveRow[]
  links: SubstituteLink[]
  people: Person[]
}) {
  const router = useRouter()
  const byId = new Map(people.map(p => [p.id, p]))
  const nameOf = (id: string | null) => (id && byId.get(id)?.name) || '—'
  const options = substituteOptions(l, busy, links, people)
  const inList = new Set(links.filter(x => x.user_id === l.user_id).map(x => x.substitute_id))
  // Ready for one tap: the substitute found when asking, else the first free one
  // from the person's list; nobody when the person has no list.
  const [sub, setSub] = useState<string>(l.substitute_id ?? options.find(o => !o.busy && inList.has(o.person.id))?.person.id ?? '')
  const [refusing, setRefusing] = useState(false)
  const [reason, setReason] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const person = byId.get(l.user_id)

  async function send(body: Record<string, unknown>) {
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/leave/${l.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error || 'Не мина. Опитайте пак.')
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSending(false)
    }
  }

  return (
    <li className="space-y-3 rounded-lg border border-amber-200 bg-white p-4" data-testid="leave-approval">
      <div>
        <p className="text-base font-semibold text-slate-900">{nameOf(l.user_id)}{person?.store && <span className="font-normal text-slate-500"> · {person.store}</span>}</p>
        <p className="text-sm font-medium text-slate-800">
          {rangeText(l.start_date, l.end_date, today)} · {daysWord(dayCount(l.start_date, l.end_date))}
          {l.kind && <span className="font-normal text-slate-500"> · {KIND_LABEL[l.kind]}</span>}
        </p>
        {l.kind === 'paid' && <p className="text-xs text-slate-500">{workDays(l.start_date, l.end_date)} работни дни</p>}
        {l.note && <p className="mt-1 text-sm text-slate-600">„{l.note}“</p>}
        {l.kind === 'paid' && <BalanceLine balance={leaveBalance(l.user_id, Number(l.start_date.slice(0, 4)), leaves, allowances)} className="mt-1" />}
      </div>

      <label className="block space-y-1">
        <span className="text-sm font-medium text-slate-700">Кой замества</span>
        <select className="h-11 w-full rounded-md border border-input bg-white px-2 text-sm" value={sub} onChange={e => setSub(e.target.value)}
          aria-label={`Заместник на ${nameOf(l.user_id)}`}>
          <option value="">Никой не замества</option>
          {options.map(o => (
            <option key={o.person.id} value={o.person.id} disabled={!!o.busy}>
              {o.person.name}{o.person.store ? ` · ${o.person.store}` : ''}{inList.has(o.person.id) ? ' ★' : ''}{o.busy ? ` — ${busyText(o.busy, nameOf, today)}` : ''}
            </option>
          ))}
        </select>
        <span className="text-xs text-slate-500">★ = от списъка му със заместници. Заетите не могат да се изберат.</span>
      </label>
      {!sub && <Note tone="warn" small>Никой няма да замества {nameOf(l.user_id)}.</Note>}

      {refusing ? (
        <div className="space-y-2">
          <Input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} placeholder="Причина (по избор), напр. инвентаризация" aria-label="Причина за отказ" />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" className="h-11 flex-1 gap-2 sm:flex-none" disabled={sending}
              onClick={() => send({ action: 'refuse', reason: reason.trim() || null })}><X />Откажи</Button>
            <Button type="button" variant="ghost" className="h-11" onClick={() => setRefusing(false)}>Назад</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-11 flex-1 gap-2 sm:flex-none" disabled={sending} data-testid="leave-approve"
            onClick={() => send({ action: 'approve', substitute_id: sub || null })}><Check />Одобри</Button>
          <Button type="button" variant="outline" className="h-11 flex-1 sm:flex-none" disabled={sending} onClick={() => setRefusing(true)}>Откажи…</Button>
        </div>
      )}
      {error && <Note tone="danger" small>{error}</Note>}
    </li>
  )
}
