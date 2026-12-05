'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowDown, ArrowUp, Pencil, Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Hint, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { leaveBalance, substitutesOf, type Allowance, type Balance, type LeaveRow, type Person, type SubstituteLink } from '@/lib/leave/leave'

/**
 * CEO, „Служители“: for each person the agreed paid leave days for the year
 * (taken / waiting / left) and who may stand in, in order. One „Промени“ per
 * person opens both. A table on a computer, cards on a phone.
 */
export function LeaveSubstitutes({ people, links, leaves, allowances, year, today }: {
  people: Person[]
  links: SubstituteLink[]
  /** Everyone's leave with the kind (the CEO's view), for the days. */
  leaves: LeaveRow[]
  allowances: Allowance[]
  year: number
  today: string
}) {
  const [editing, setEditing] = useState<Person | null>(null)
  const rows = [...people]
    .sort((a, b) => (a.store ?? 'яяя').localeCompare(b.store ?? 'яяя', 'bg') || a.name.localeCompare(b.name, 'bg'))
    .map(p => ({ p, b: leaveBalance(p.id, year, leaves, allowances, today), subs: substitutesOf(p.id, links, people) }))
  const subsText = (subs: Person[]) => (subs.length ? subs.map(s => s.name).join(', ') : '—')

  return (
    <section className="space-y-3" aria-label="Служители" data-testid="leave-people">
      <Hint small>Дните са работни дни платен отпуск за {year}. „Взети“ са изминалите, „Предстоят“ са одобрените напред. Заместниците са по ред: отпуската минава, ако някой от тях е свободен. Без заместници не се проверява.</Hint>

      {/* Computer */}
      <div className="hidden overflow-hidden rounded-lg border bg-white md:block">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs font-medium text-slate-600">
            <tr>
              <th className="px-3 py-2">Служител</th>
              <th className="px-3 py-2 text-right">Полагаеми</th>
              <th className="px-3 py-2 text-right">Взети</th>
              <th className="px-3 py-2 text-right">Предстоят</th>
              <th className="px-3 py-2 text-right">Чакат</th>
              <th className="px-3 py-2 text-right">Остават</th>
              <th className="px-3 py-2">Заместници</th>
              <th className="px-3 py-2"><span className="sr-only">Промени</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map(({ p, b, subs }) => (
              <tr key={p.id}>
                <td className="px-3 py-2"><div className="font-medium text-slate-900">{p.name}</div><div className="text-xs text-slate-500">{p.store ?? 'Без обект'}</div></td>
                <td className="px-3 py-2 text-right tabular-nums">{b.allowance ?? <span className="text-slate-400">—</span>}</td>
                <td className="px-3 py-2 text-right tabular-nums">{b.taken}</td>
                <td className={cn('px-3 py-2 text-right tabular-nums', !b.upcoming && 'text-slate-400')}>{b.upcoming}</td>
                <td className={cn('px-3 py-2 text-right tabular-nums', b.pending ? 'text-amber-700' : 'text-slate-400')}>{b.pending}</td>
                <td className={cn('px-3 py-2 text-right font-semibold tabular-nums', leftTone(b))}>{b.left ?? '—'}</td>
                <td className="max-w-[16rem] px-3 py-2 text-slate-700"><span className="line-clamp-2">{subsText(subs)}</span></td>
                <td className="px-3 py-2 text-right">
                  <Button type="button" variant="ghost" className="h-9 gap-1.5" onClick={() => setEditing(p)} aria-label={`Промени ${p.name}`}><Pencil />Промени</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone */}
      <ul className="space-y-2 md:hidden">
        {rows.map(({ p, b, subs }) => (
          <li key={p.id}>
            <button type="button" onClick={() => setEditing(p)} className="w-full rounded-lg border bg-white px-3 py-2.5 text-left" aria-label={`Промени ${p.name}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-900">{p.name}</div>
                  <div className="text-xs text-slate-500">{p.store ?? 'Без обект'}</div>
                </div>
                <div className="shrink-0 text-right">
                  <div className={cn('text-lg font-semibold leading-tight', leftTone(b))}>{b.left ?? '—'}</div>
                  <div className="text-xs text-slate-500">{b.allowance === null ? 'няма въведени' : `остават от ${b.allowance}`}</div>
                </div>
              </div>
              <div className="mt-1 text-xs text-slate-600">Взети {b.taken}{b.upcoming ? ` · предстоят ${b.upcoming}` : ''}{b.pending ? ` · чакат ${b.pending}` : ''} · Заместници: {subsText(subs)}</div>
            </button>
          </li>
        ))}
      </ul>

      {editing && (
        <PersonEditor key={editing.id} person={editing} people={people} year={year}
          initialDays={leaveBalance(editing.id, year, leaves, allowances, today).allowance}
          initialSubs={substitutesOf(editing.id, links, people).map(s => s.id)}
          onClose={() => setEditing(null)} />
      )}
    </section>
  )
}

function leftTone(b: Balance): string {
  if (b.left === null) return 'text-slate-400'
  return b.left < 0 ? 'text-red-700' : 'text-emerald-700'
}

function PersonEditor({ person, people, year, initialDays, initialSubs, onClose }: {
  person: Person
  people: Person[]
  year: number
  initialDays: number | null
  initialSubs: string[]
  onClose: () => void
}) {
  const router = useRouter()
  const [daysText, setDaysText] = useState(initialDays === null ? '' : String(initialDays))
  const [list, setList] = useState<string[]>(initialSubs)
  const [adding, setAdding] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const byId = new Map(people.map(p => [p.id, p]))
  const free = people
    .filter(p => p.id !== person.id && !list.includes(p.id))
    .sort((a, b) => (a.store_id === person.store_id ? 0 : 1) - (b.store_id === person.store_id ? 0 : 1) || a.name.localeCompare(b.name, 'bg'))

  const move = (i: number, d: number) => setList(l => {
    const j = i + d
    if (j < 0 || j >= l.length) return l
    const n = [...l]
    ;[n[i], n[j]] = [n[j], n[i]]
    return n
  })

  async function save() {
    const t = daysText.trim()
    const days = t === '' ? null : Number(t)
    if (days !== null && (!Number.isInteger(days) || days < 0 || days > 366)) { setError('Дните са цяло число от 0 до 366.'); return }
    setSaving(true)
    setError(null)
    try {
      const put = (url: string, body: unknown) => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const calls: Promise<Response>[] = []
      if (days !== initialDays) calls.push(put('/api/leave/allowance', { user_id: person.id, year, days }))
      if (list.join() !== initialSubs.join()) calls.push(put('/api/leave/substitutes', { user_id: person.id, substitute_ids: list }))
      for (const res of await Promise.all(calls)) {
        if (!res.ok) {
          const json = await res.json().catch(() => ({}))
          setError(json.error || 'Не мина. Опитайте пак.')
          router.refresh()
          return
        }
      }
      onClose()
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-md" data-testid="leave-person" onOpenAutoFocus={e => e.preventDefault()}>
        <div className="border-b px-5 pb-3 pt-5">
          <DialogTitle className="pr-6 text-lg">{person.name}</DialogTitle>
          <DialogDescription>{person.store ?? 'Без обект'}</DialogDescription>
        </div>
        <div className="space-y-5 overflow-y-auto px-5 py-4">
          <label className="block space-y-1">
            <span className="text-sm font-semibold text-slate-900">Полагаеми дни платен отпуск за {year}</span>
            <Input type="number" inputMode="numeric" min={0} max={366} value={daysText} onChange={e => setDaysText(e.target.value)}
              className="h-11 w-28" placeholder="напр. 20" />
          </label>

          <div className="space-y-2">
            <p className="text-sm font-semibold text-slate-900">Кой го замества (по ред)</p>
            {list.length === 0 ? (
              <p className="text-sm text-slate-500">Никой. Отпуската му не се проверява за заместник.</p>
            ) : (
              <ol className="space-y-1.5">
                {list.map((id, i) => (
                  <li key={id} className="flex items-center gap-1 rounded-md border px-2 py-1">
                    <span className="w-5 text-sm text-slate-500">{i + 1}.</span>
                    <span className="min-w-0 flex-1 truncate text-sm">{byId.get(id)?.name ?? '—'}<span className="text-slate-500">{byId.get(id)?.store ? ` · ${byId.get(id)?.store}` : ''}</span></span>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={i === 0} onClick={() => move(i, -1)} aria-label="По-напред"><ArrowUp /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" disabled={i === list.length - 1} onClick={() => move(i, 1)} aria-label="По-назад"><ArrowDown /></Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={() => setList(l => l.filter(x => x !== id))} aria-label="Махни"><X /></Button>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex gap-2">
              <select className="h-11 min-w-0 flex-1 rounded-md border border-input bg-white px-2 text-sm" value={adding}
                onChange={e => setAdding(e.target.value)} aria-label="Добави заместник">
                <option value="">Добави колега…</option>
                {free.map(p => <option key={p.id} value={p.id}>{p.name}{p.store ? ` · ${p.store}` : ''}</option>)}
              </select>
              <Button type="button" variant="outline" className="h-11 gap-1.5" disabled={!adding} onClick={() => { setList(l => [...l, adding]); setAdding('') }}>
                <Plus />Добави
              </Button>
            </div>
          </div>
          {error && <Note tone="danger" small>{error}</Note>}
        </div>
        <div className="flex gap-2 border-t px-5 py-3">
          <Button type="button" variant="outline" className="h-11" onClick={onClose}>Отказ</Button>
          <Button type="button" className="h-11 flex-1" disabled={saving} onClick={save} data-testid="leave-person-save">Запази</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
