'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Pencil, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Hint, Note, SectionTitle } from '@/components/ui/text'
import { leaveBalance, substitutesOf, type Allowance, type LeaveRow, type Person, type SubstituteLink } from '@/lib/leave/leave'
import { Input } from '@/components/ui/input'
import { BalanceLine } from './leave-balance'

/**
 * „Кой кого замества“ (CEO): for each person, the colleagues who may stand in,
 * in order — the first free one is chosen. With nobody listed the person needs
 * no substitute and their leave is not checked.
 */
export function LeaveSubstitutes({ people, links, leaves, allowances, year }: {
  people: Person[]
  links: SubstituteLink[]
  /** Everyone's leave with the kind (the CEO's view), for the days. */
  leaves: LeaveRow[]
  allowances: Allowance[]
  year: number
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [editingDays, setEditingDays] = useState<string | null>(null)
  const sorted = [...people].sort((a, b) => (a.store ?? 'яяя').localeCompare(b.store ?? 'яяя', 'bg') || a.name.localeCompare(b.name, 'bg'))
  return (
    <section className="space-y-3" aria-labelledby="leave-subs">
      <SectionTitle><span id="leave-subs">Служители: дни отпуск и кой кого замества</span></SectionTitle>
      <Hint>Въведете полагаемите дни платен отпуск за {year} по уговорката. Отбележете за всеки кой може да го замести, по ред: отпуска се пуска само ако някой от тях е свободен. Без никого — не се проверява.</Hint>
      <ul className="divide-y rounded-lg border bg-white">
        {sorted.map(p => (
          <li key={p.id} className="px-3 py-2.5">
            {editing === p.id ? (
              <SubstituteEditor person={p} people={sorted} initial={substitutesOf(p.id, links, people).map(s => s.id)} onDone={() => setEditing(null)} />
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{p.name}{p.store && <span className="font-normal text-slate-500"> · {p.store}</span>}</p>
                  <p className="text-sm text-slate-600">
                    {(() => {
                      const subs = substitutesOf(p.id, links, people)
                      return subs.length ? subs.map((s, i) => `${i + 1}. ${s.name}`).join(', ') : <span className="italic text-slate-500">Не е нужен заместник</span>
                    })()}
                  </p>
                </div>
                <Button type="button" variant="outline" className="h-10 gap-1.5" onClick={() => setEditing(p.id)} aria-label={`Промени заместниците на ${p.name}`}>
                  <Pencil />Заместници
                </Button>
              </div>
            )}
            {editingDays === p.id ? (
              <AllowanceEditor person={p} year={year} initial={leaveBalance(p.id, year, leaves, allowances).allowance} onDone={() => setEditingDays(null)} />
            ) : (
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                <BalanceLine balance={leaveBalance(p.id, year, leaves, allowances)} className="min-w-0 flex-1" />
                <Button type="button" variant="ghost" className="h-10 gap-1.5" onClick={() => setEditingDays(p.id)} aria-label={`Полагаеми дни на ${p.name}`}>
                  <Pencil />Дни
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function SubstituteEditor({ person, people, initial, onDone }: { person: Person; people: Person[]; initial: string[]; onDone: () => void }) {
  const router = useRouter()
  const [list, setList] = useState<string[]>(initial)
  const [adding, setAdding] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const byId = new Map(people.map(p => [p.id, p]))
  const free = people
    .filter(p => p.id !== person.id && !list.includes(p.id))
    .sort((a, b) => (a.store_id === person.store_id ? 0 : 1) - (b.store_id === person.store_id ? 0 : 1))

  const move = (i: number, d: number) => setList(l => {
    const n = [...l]
    const j = i + d
    if (j < 0 || j >= n.length) return l
    ;[n[i], n[j]] = [n[j], n[i]]
    return n
  })

  async function save() {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/leave/substitutes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: person.id, substitute_ids: list }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error || 'Не мина. Опитайте пак.'); return }
      onDone()
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold text-slate-900">Кой замества {person.name}{person.store ? ` (${person.store})` : ''}</p>
      {list.length === 0 ? (
        <p className="text-sm italic text-slate-500">Никой — отпуската не се проверява.</p>
      ) : (
        <ol className="space-y-1.5">
          {list.map((id, i) => (
            <li key={id} className="flex items-center gap-2 rounded-md border px-2 py-1.5">
              <span className="w-5 text-sm text-slate-500">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate text-sm">{byId.get(id)?.name ?? '—'}{byId.get(id)?.store && <span className="text-slate-500"> · {byId.get(id)?.store}</span>}</span>
              <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={i === 0} onClick={() => move(i, -1)} aria-label="По-напред"><ArrowUp /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="По-назад"><ArrowDown /></Button>
              <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => setList(l => l.filter(x => x !== id))} aria-label="Махни"><X /></Button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <select className="h-11 min-w-0 flex-1 rounded-md border border-input bg-white px-2 text-sm sm:max-w-xs" value={adding}
          onChange={e => setAdding(e.target.value)} aria-label="Добави заместник">
          <option value="">Изберете колега…</option>
          {free.map(p => <option key={p.id} value={p.id}>{p.name}{p.store ? ` · ${p.store}` : ''}</option>)}
        </select>
        <Button type="button" variant="outline" className="h-11 gap-1.5" disabled={!adding} onClick={() => { setList(l => [...l, adding]); setAdding('') }}>
          <Plus />Добави
        </Button>
      </div>
      {error && <Note tone="danger" small>{error}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-11 flex-1 sm:flex-none" disabled={saving} onClick={save}>Запази</Button>
        <Button type="button" variant="ghost" className="h-11" onClick={onDone}>Отказ</Button>
      </div>
    </div>
  )
}

function AllowanceEditor({ person, year, initial, onDone }: { person: Person; year: number; initial: number | null; onDone: () => void }) {
  const router = useRouter()
  const [text, setText] = useState(initial === null ? '' : String(initial))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    const t = text.trim()
    const days = t === '' ? null : Number(t)
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 366)) { setError('Цяло число от 0 до 366.'); return }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/leave/allowance', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: person.id, year, days }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error || 'Не мина. Опитайте пак.'); return }
      onDone()
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mt-2 space-y-2 rounded-md bg-slate-50 p-2">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-700">Полагаеми дни за {year}:</span>
        <Input type="number" inputMode="numeric" min={0} max={366} value={text} onChange={e => setText(e.target.value)}
          className="h-11 w-24" aria-label={`Полагаеми дни на ${person.name} за ${year}`} />
      </label>
      {error && <Note tone="danger" small>{error}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-11 flex-1 sm:flex-none" disabled={saving} onClick={save}>Запази</Button>
        <Button type="button" variant="ghost" className="h-11" onClick={onDone}>Отказ</Button>
      </div>
    </div>
  )
}
