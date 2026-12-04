'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CalendarPlus, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Meta } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import type { Person } from '@/lib/meetings/data'

const DURATIONS = [15, 30, 45, 60, 90, 120]

function nextHour(): { date: string; time: string } {
  const d = new Date(Date.now() + 60 * 60_000)
  const date = d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
  const hour = d.toLocaleTimeString('en-GB', { timeZone: 'Europe/Sofia', hour: '2-digit', hour12: false })
  return { date, time: `${hour.slice(0, 2)}:00` }
}

/**
 * „Насрочи среща“ (admins): theme, day, hour, how long, who. „Всички“ invites
 * everyone active; „Избрани“ shows people by store, with a tick per store.
 */
export function ScheduleForm({ people, onDone, request = false, canRecord = false }: {
  people: Person[]
  /** Recordings are set up and this is an admin: the „Запиши срещата“ tick. */
  canRecord?: boolean
  onDone: () => void
  /** „Поискай среща“ (not an admin): only admins can be chosen, no „Всички“. */
  request?: boolean
}) {
  const router = useRouter()
  const [start] = useState(nextHour)
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(start.date)
  const [time, setTime] = useState(start.time)
  const [duration, setDuration] = useState(60)
  const [audience, setAudience] = useState<'all' | 'some'>(request ? 'some' : 'all')
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [notes, setNotes] = useState('')
  const [record, setRecord] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const groups = useMemo(() => {
    const m = new Map<string, Person[]>()
    for (const p of people) {
      const key = request ? 'Администратори' : p.store ?? 'Без магазин'
      m.set(key, [...(m.get(key) ?? []), p])
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'bg'))
  }, [people, request])

  function toggle(ids: string[], on: boolean) {
    setChosen(prev => {
      const next = new Set(prev)
      for (const id of ids) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, notes: notes || null, date, time, duration_min: duration, audience, invitees: [...chosen], record: canRecord && record }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(json.error || 'Не мина. Опитай пак.')
        return
      }
      router.refresh()
      onDone()
    } catch {
      setError('Няма връзка. Опитай пак.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-4 shadow-sm">
      <p className="flex items-center gap-2 text-base font-semibold text-slate-900">
        <CalendarPlus className="h-5 w-5 text-primary" />{request ? 'Поискай среща с администратор' : 'Насрочи среща'}
      </p>

      <label className="block space-y-1">
        <span className="text-sm font-medium">Тема</span>
        <Input value={title} onChange={e => setTitle(e.target.value)}
          placeholder={request ? 'Например: Не мога да приема пратка' : 'Например: Нови продукти за декември'} maxLength={200} required />
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block space-y-1">
          <span className="text-sm font-medium">Ден</span>
          <Input type="date" value={date} onChange={e => setDate(e.target.value)} required />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Час</span>
          <Input type="time" value={time} onChange={e => setTime(e.target.value)} step={300} required />
        </label>
        <label className="block space-y-1">
          <span className="text-sm font-medium">Колко време</span>
          <select
            value={duration}
            onChange={e => setDuration(Number(e.target.value))}
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {DURATIONS.map(d => <option key={d} value={d}>{d < 60 ? `${d} минути` : d === 60 ? '1 час' : `${d / 60} часа`}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{request ? 'С кого' : 'Кой да влезе'}</legend>
        {!request && <div className="flex flex-wrap gap-2">
          {(['all', 'some'] as const).map(a => (
            <button
              key={a}
              type="button"
              onClick={() => setAudience(a)}
              className={cn('h-10 rounded-full border px-4 text-sm font-medium',
                audience === a ? 'border-primary bg-primary text-primary-foreground' : 'bg-white text-slate-800')}
              aria-pressed={audience === a}
            >
              {a === 'all' ? `Всички (${people.length})` : 'Избрани хора'}
            </button>
          ))}
        </div>}
        {audience === 'some' && (
          <div className="max-h-80 space-y-3 overflow-y-auto rounded-lg border bg-slate-50 p-3">
            {groups.map(([store, list]) => {
              const ids = list.map(p => p.id)
              const all = ids.every(id => chosen.has(id))
              return (
                <div key={store} className="space-y-1">
                  <label className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <input type="checkbox" className="h-4 w-4" checked={all} onChange={e => toggle(ids, e.target.checked)} />
                    {store}
                  </label>
                  <div className="grid grid-cols-1 gap-1 pl-6 sm:grid-cols-2">
                    {list.map(p => (
                      <label key={p.id} className="flex min-w-0 items-center gap-2 text-sm text-slate-700">
                        <input type="checkbox" className="h-4 w-4" checked={chosen.has(p.id)} onChange={e => toggle([p.id], e.target.checked)} />
                        <span className="truncate">{p.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {audience === 'some' && <Meta>Избрани: {chosen.size}. Ти влизаш винаги.</Meta>}
      </fieldset>

      <label className="block space-y-1">
        <span className="text-sm font-medium">Бележка (по желание)</span>
        <Textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} maxLength={2000}
          placeholder="Какво ще обсъждаме, какво да подготвят" />
      </label>

      {canRecord && (
        <label className="flex items-start gap-2 rounded-lg border bg-slate-50 p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={record} onChange={e => setRecord(e.target.checked)} />
          <span>
            <span className="font-medium text-slate-900">Запиши срещата</span>
            <span className="block text-slate-600">Записът тръгва, щом влезе администратор. После поканените го гледат в „Срещи“.</span>
          </span>
        </label>
      )}

      <Hint small>Поканените получават известие и виждат срещата в „Задачи“. Бутонът „Влез“ светва 15 минути преди началото.</Hint>

      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>Откажи</Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2 className="animate-spin" />}{request ? 'Поискай' : 'Насрочи'}
        </Button>
      </div>
    </form>
  )
}
