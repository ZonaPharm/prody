'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Note } from '@/components/ui/text'
import {
  KIND_LABEL, busyText, dayCount, daysWord, leaveBalance, rangeText, substituteOptions, workDays,
  type Allowance, type LeaveRow, type Person, type SubstituteLink,
} from '@/lib/leave/leave'
import { showNextStep } from '@/components/next-step/next-step'
import { afterLeaveAnswered } from '@/lib/next-step/build'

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
    <section className="space-y-3" aria-label="Чакат одобрение">
      {waiting.length === 0 && <Empty className="rounded-lg border bg-white">Няма молби за одобрение.</Empty>}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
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
      else {
        const sub = typeof body.substitute_id === 'string' ? body.substitute_id : null
        showNextStep(afterLeaveAnswered({ approved: body.action === 'approve', person: nameOf(l.user_id), substitute: sub ? nameOf(sub) : null }))
      }
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSending(false)
    }
  }

  const list = options.filter(o => inList.has(o.person.id))
  const freeOthers = options.filter(o => !inList.has(o.person.id) && !o.busy)
  const busyOthers = options.filter(o => !inList.has(o.person.id) && o.busy)
  const label = (o: typeof options[number]) => `${o.person.name}${o.person.store ? ` · ${o.person.store}` : ''}${o.busy ? ` — ${busyText(o.busy, nameOf, today)}` : ''}`
  const balance = l.kind === 'paid' ? leaveBalance(l.user_id, Number(l.start_date.slice(0, 4)), leaves, allowances, today) : null

  return (
    <li className="flex flex-col gap-3 rounded-lg border bg-white p-4 shadow-sm" data-testid="leave-approval">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-slate-900">{nameOf(l.user_id)}</p>
          <p className="text-sm text-slate-500">{person?.store ?? 'Без обект'}</p>
        </div>
        {l.kind && <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">{KIND_LABEL[l.kind]}</span>}
      </div>
      <div className="rounded-md bg-slate-50 px-3 py-2 text-sm">
        <p className="font-semibold text-slate-900">
          {rangeText(l.start_date, l.end_date, today)}
          <span className="font-normal text-slate-600"> · {l.kind === 'paid' ? `${workDays(l.start_date, l.end_date)} работни дни` : daysWord(dayCount(l.start_date, l.end_date))}</span>
        </p>
        {balance && balance.left !== null && (
          <p className={balance.left < 0 ? 'text-red-700' : 'text-slate-600'}>Остават {balance.left} от {balance.allowance} дни (с тази)</p>
        )}
        {l.note && <p className="mt-1 text-slate-600">„{l.note}“</p>}
      </div>

      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-20 shrink-0 font-medium text-slate-700">Замества</span>
        <select className="h-11 min-w-0 flex-1 rounded-md border border-input bg-white px-2 text-sm" value={sub} onChange={e => setSub(e.target.value)}
          aria-label={`Заместник на ${nameOf(l.user_id)}`}>
          <option value="">Никой</option>
          {list.length > 0 && <optgroup label="От списъка му">{list.map(o => <option key={o.person.id} value={o.person.id} disabled={!!o.busy}>{label(o)}</option>)}</optgroup>}
          {freeOthers.length > 0 && <optgroup label="Други свободни">{freeOthers.map(o => <option key={o.person.id} value={o.person.id}>{label(o)}</option>)}</optgroup>}
          {busyOthers.length > 0 && <optgroup label="Заети">{busyOthers.map(o => <option key={o.person.id} value={o.person.id} disabled>{label(o)}</option>)}</optgroup>}
        </select>
      </label>

      {refusing ? (
        <div className="space-y-2">
          <Input value={reason} onChange={e => setReason(e.target.value)} maxLength={300} placeholder="Причина (по избор)" aria-label="Причина за отказ" />
          <div className="flex gap-2">
            <Button type="button" variant="destructive" className="h-11 flex-1 gap-2" disabled={sending}
              onClick={() => send({ action: 'refuse', reason: reason.trim() || null })}><X />Откажи</Button>
            <Button type="button" variant="ghost" className="h-11" onClick={() => setRefusing(false)}>Назад</Button>
          </div>
        </div>
      ) : (
        <div className="mt-auto flex gap-2">
          <Button type="button" className="h-11 flex-1 gap-2" disabled={sending} data-testid="leave-approve"
            onClick={() => send({ action: 'approve', substitute_id: sub || null })}><Check />Одобри</Button>
          <Button type="button" variant="outline" className="h-11" disabled={sending} onClick={() => setRefusing(true)}>Откажи</Button>
        </div>
      )}
      {error && <Note tone="danger" small>{error}</Note>}
    </li>
  )
}
