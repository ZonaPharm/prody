'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Pencil, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Hint, Note, SectionTitle } from '@/components/ui/text'
import { substitutesOf, type Person, type SubstituteLink } from '@/lib/leave/leave'

/**
 * „Кой кого замества“ (CEO): for each person, the colleagues who may stand in,
 * in order — the first free one is chosen. With nobody listed the person needs
 * no substitute and their leave is not checked.
 */
export function LeaveSubstitutes({ people, links }: { people: Person[]; links: SubstituteLink[] }) {
  const [editing, setEditing] = useState<string | null>(null)
  const sorted = [...people].sort((a, b) => (a.store ?? 'яяя').localeCompare(b.store ?? 'яяя', 'bg') || a.name.localeCompare(b.name, 'bg'))
  return (
    <section className="space-y-3" aria-labelledby="leave-subs">
      <SectionTitle><span id="leave-subs">Кой кого замества</span></SectionTitle>
      <Hint>Отбележете за всеки кой може да го замести, по ред. Отпуска се пуска само ако някой от тях е свободен. Без никого — не се проверява.</Hint>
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
                  <Pencil />Промени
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
