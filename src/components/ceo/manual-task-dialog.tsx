'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { DateField } from '@/components/ui/date-field'
import { GROUP_LABEL, type WorkGroup } from '@/lib/ceo/workload'
import type { BriefPerson } from '@/lib/ceo/brief-data'
import { showNextStep } from '@/components/next-step/next-step'
import { afterTaskGiven } from '@/lib/next-step/build'

/**
 * „Нова задача“ (Владимир, 2026-12-05): work given directly that does not come
 * from the deliveries, with an estimate of the time it takes and a deadline.
 * Any active person may get it: it is work of another kind, not tied to a role.
 */

const GROUPS: WorkGroup[] = ['office', 'stores', 'admins']

/** What the app counts by itself; everything else is a task given here. */
export const COUNTED_BY_ITSELF = 'Продажби, приети доставки, етикети, опаковани, изпратени и приети пратки, проблеми'

export function ManualTaskDialog({ open, onOpenChange, people, personId, today }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  people: BriefPerson[]
  /** Chosen beforehand („Дай задача“ beside a free person). */
  personId?: string
  today: string
}) {
  const router = useRouter()
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [who, setWho] = useState(personId ?? '')
  const [hours, setHours] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shownFor, setShownFor] = useState<string | undefined>(personId)
  if (personId !== shownFor) {
    setShownFor(personId)
    setWho(personId ?? '')
  }

  const h = hours.trim() === '' ? null : Number(hours.replace(',', '.'))
  const badHours = h != null && (!Number.isFinite(h) || h <= 0 || h > 2000)
  const ready = title.trim() !== '' && who !== '' && !badHours

  async function save() {
    if (!ready) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/ceo/manual-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: title.trim(), note: note.trim() || null, assigneeId: who, estimateHours: h, dueDate: due || null }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error || 'Не мина. Опитайте пак.'); return }
      showNextStep(afterTaskGiven({
        person: people.find(p => p.id === who)?.name ?? 'Човекът',
        due: due ? `${due.slice(8, 10)}.${due.slice(5, 7)}` : null,
      }))
      setTitle(''); setNote(''); setHours(''); setDue('')
      onOpenChange(false)
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg gap-3 p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Нова задача</DialogTitle>
          <DialogDescription>
            За работа, която приложението не брои само. Човекът я вижда в „Задачи“ и натиска „Готово“, а времето влиза в натоварването му.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3 overflow-y-auto" onSubmit={e => { e.preventDefault(); save() }}>
          <div className="space-y-1">
            <Label htmlFor="mt-title">Какво да се свърши</Label>
            <Input id="mt-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} placeholder="Например: Подреди витрината" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="mt-who">На кого</Label>
            <select id="mt-who" value={who} onChange={e => setWho(e.target.value)} className="h-10 w-full rounded-md border bg-white px-2 text-sm">
              <option value="">Изберете човек</option>
              {GROUPS.map(g => {
                const list = people.filter(p => p.group === g)
                return list.length ? (
                  <optgroup key={g} label={GROUP_LABEL[g]}>
                    {list.map(p => <option key={p.id} value={p.id}>{p.name}{p.place !== GROUP_LABEL[g] ? ` · ${p.place}` : ''}</option>)}
                  </optgroup>
                ) : null
              })}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="mt-hours">Около колко часа работа</Label>
              <Input id="mt-hours" inputMode="decimal" value={hours} onChange={e => setHours(e.target.value)} placeholder="Например 2 или 1,5" aria-invalid={badHours} />
              {badHours && <p className="text-xs text-red-700">Число над 0, например 2 или 1,5.</p>}
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="mt-due">Срок (по желание)</Label>
              <DateField id="mt-due" value={due} onChange={setDue} min={today} allowEmpty />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mt-note">Подробности (по желание)</Label>
            <Textarea id="mt-note" value={note} maxLength={2000} rows={3} onChange={e => setNote(e.target.value)} />
          </div>
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Само се броят: {COUNTED_BY_ITSELF.toLowerCase()}. Тях не ги давайте тук.
          </p>
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>Отказ</Button>
            <Button type="submit" disabled={busy || !ready}>Възложи задачата</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
