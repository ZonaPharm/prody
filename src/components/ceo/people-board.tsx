'use client'

import { useState, type DragEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlarmClock, ArrowRightLeft, ChevronRight, GripVertical, Loader2, Plus, UserX } from 'lucide-react'
import { ManualTaskDialog } from './manual-task-dialog'
import type { BriefData, BriefPerson } from '@/lib/ceo/brief-data'
import { GROUP_LABEL, type WorkGroup } from '@/lib/ceo/workload'
import { TASK_LABEL, formatHours } from '@/lib/ceo/tasks-report'
import { dueText, hoursText } from '@/lib/ceo/manual-tasks'
import { boardCards, NOBODY, type BoardCard } from '@/lib/ceo/board'
import { Button } from '@/components/ui/button'
import { Meta, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'

/**
 * „Табло по хора“ (Владимир, 2026-12-05): only for the CEO. A column per
 * person with what is on their name now, „Никой“ for what nobody took, and
 * „Свободни“ for who has nothing. Moving a card gives the task to that person.
 * Roles are kept: a task from the work goes only to someone who may do it
 * (the same check as „Поемам“ and claim_task); a task the CEO gave, to anyone.
 * Drag with the mouse, or „Премести“ on a phone and with the keyboard.
 */

const GROUPS: WorkGroup[] = ['office', 'stores', 'admins']

export function PeopleBoard({ data }: { data: BriefData }) {
  const router = useRouter()
  const cards = boardCards(data)
  const [dragging, setDragging] = useState<BoardCard | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [giving, setGiving] = useState<string | null>(null)

  const byOwner = new Map<string, BoardCard[]>()
  for (const c of cards) byOwner.set(c.owner, [...(byOwner.get(c.owner) ?? []), c])
  const busyPeople = data.people.filter(p => byOwner.has(p.id))
  const idle = data.people.filter(p => !byOwner.has(p.id))
  const nameOf = (id: string) => id === NOBODY ? 'Никой' : data.people.find(p => p.id === id)?.name ?? 'избрания'

  async function move(c: BoardCard, to: string) {
    if (to === c.owner || !c.may(to)) return
    setBusy(c.key)
    setMsg(null)
    try {
      const res = c.manualId
        ? await fetch(`/api/ceo/manual-tasks/${c.manualId}/assign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: to }) })
        : await fetch('/api/ceo/assign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: c.kind, ref: c.ref, userId: to === NOBODY ? null : to }) })
      const json = await res.json().catch(() => ({}))
      setMsg(res.ok
        ? { ok: true, text: to === NOBODY ? `„${c.title}“ вече не е на ничие име.` : `„${c.title}“ е дадена на ${nameOf(to)}. Получи известие.` }
        : { ok: false, text: json.error || 'Не мина. Опитайте пак.' })
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setMsg({ ok: false, text: 'Няма връзка. Опитайте пак.' })
    } finally {
      setBusy(null)
    }
  }

  // Drop targets: a column or a free person.
  const target = (id: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!dragging || !dragging.may(id) || dragging.owner === id) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (over !== id) setOver(id)
    },
    onDragLeave: () => setOver(o => (o === id ? null : o)),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      const c = dragging
      setOver(null)
      setDragging(null)
      if (c) move(c, id)
    },
  })
  const look = (id: string) => !dragging ? '' : dragging.owner === id ? '' : dragging.may(id)
    ? over === id ? 'ring-2 ring-primary bg-primary/5' : 'ring-1 ring-primary/40'
    : 'opacity-40'

  const column = (id: string, title: string, sub: string | null, list: BoardCard[], tone: 'nobody' | 'person') => (
    <section key={id} {...target(id)} aria-label={title}
      className={cn('flex min-w-0 flex-col rounded-xl border bg-slate-50/70 transition', look(id))}>
      <header className="flex items-center gap-2 border-b px-3 py-2">
        {tone === 'nobody' ? <UserX className="h-4 w-4 shrink-0 text-amber-700" /> : (
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200" aria-hidden>{initials(title)}</span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-slate-900">{title}</span>
          {sub && <span className="block truncate text-xs text-slate-500">{sub}</span>}
        </span>
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-semibold tabular-nums text-slate-700 ring-1 ring-slate-200">{list.length}</span>
      </header>
      <ul className="space-y-2 p-2">
        {list.length === 0 && <li className="px-1 py-2 text-sm text-emerald-700">Нищо не чака.</li>}
        {list.map(c => (
          <CardItem key={c.key} c={c} people={data.people} busy={busy === c.key} onMove={to => move(c, to)}
            onDragStart={() => setDragging(c)} onDragEnd={() => { setDragging(null); setOver(null) }} />
        ))}
      </ul>
    </section>
  )

  return (
    <div className="space-y-3">
      <Meta>
        Плъзнете задача при друг човек, за да му я дадете (на телефона: „Премести“). Задачите от доставките отиват само при хора с подходяща роля:
        етикети и опаковане при Офис, приемане на пратка при продавачите от този магазин, проблем при администратор. Дадените с „Нова задача“ — при всеки.
        Приемането на пратка не чака „Поемам“: стои само при този, който работи днес в магазина (или при продавача на магазина), докато някой не я поеме.
      </Meta>
      {data.tasksError && <Note tone="warn">{data.tasksError}</Note>}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={cn('text-sm', msg.ok ? 'text-emerald-700' : 'text-red-700')}>{msg.text}</p>}

      <div className="grid min-w-0 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {column(NOBODY, 'Никой', 'Не е поета', byOwner.get(NOBODY) ?? [], 'nobody')}
        {busyPeople.map(p => column(p.id, p.name, p.place, byOwner.get(p.id) ?? [], 'person'))}

        <section aria-label="Свободни" className="flex min-w-0 flex-col rounded-xl border border-dashed bg-white">
          <header className="border-b px-3 py-2">
            <span className="block font-semibold text-slate-900">Свободни</span>
            <span className="block text-xs text-slate-500">Нищо на тяхно име. Пуснете задача върху човек или дайте нова.</span>
          </header>
          {idle.length === 0 ? <p className="px-3 py-2 text-sm text-slate-600">Всеки има нещо на свое име.</p> : (
            <div className="space-y-2 p-2">
              {GROUPS.map(g => {
                const list = idle.filter(p => p.group === g)
                return list.length ? (
                  <div key={g}>
                    <p className="px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{GROUP_LABEL[g]}</p>
                    <ul className="mt-1 space-y-1">
                      {list.map(p => (
                        <li key={p.id} {...target(p.id)} className={cn('flex items-center gap-2 rounded-lg border bg-slate-50 px-2 py-1.5 transition', look(p.id))}>
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-[11px] font-semibold text-emerald-800" aria-hidden>{initials(p.name)}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-slate-900">{p.name}</span>
                            {p.place !== GROUP_LABEL[g] && <span className="block truncate text-xs text-slate-500">{p.place}</span>}
                          </span>
                          {!data.manualError && (
                            <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 gap-1 px-2" onClick={() => setGiving(p.id)} aria-label={`Дай задача на ${p.name}`}>
                              <Plus className="h-3.5 w-3.5" />Задача
                            </Button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null
              })}
            </div>
          )}
        </section>
      </div>

      <ManualTaskDialog open={giving !== null} onOpenChange={o => { if (!o) setGiving(null) }}
        people={data.people} personId={giving ?? undefined} today={data.today} />
    </div>
  )
}

function CardItem({ c, people, busy, onMove, onDragStart, onDragEnd }: {
  c: BoardCard
  people: BriefPerson[]
  busy: boolean
  onMove: (to: string) => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const [picking, setPicking] = useState(false)
  const [to, setTo] = useState('')
  const targets = people.filter(p => p.id !== c.owner && c.may(p.id))
  const movable = targets.length > 0 || (c.owner !== NOBODY && c.may(NOBODY))
  const now = Date.now()

  return (
    <li draggable={movable && !busy} onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.key); onDragStart() }}
      onDragEnd={onDragEnd}
      className={cn('rounded-lg border bg-white p-2.5 shadow-sm', movable && 'sm:cursor-grab sm:active:cursor-grabbing', c.late && 'border-red-200')}>
      <div className="flex items-start gap-1.5">
        {movable && <GripVertical className="mt-0.5 hidden h-4 w-4 shrink-0 text-slate-300 sm:block" aria-hidden />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{c.manualId ? 'Дадена задача' : TASK_LABEL[c.kind!]}</span>
            {c.late && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-800">
                <AlarmClock className="h-3 w-3" />{c.over != null ? `+${formatHours(c.over)}` : 'след срока'}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-sm font-semibold leading-snug text-slate-900 break-words">{c.title}</p>
          {(c.dueAt || c.estimate != null) && (
            <p className="text-xs text-slate-600">
              {[c.dueAt ? `${c.late ? 'срокът беше' : 'до'} ${dueText(c.dueAt, now)}` : '', c.estimate != null ? `около ${hoursText(c.estimate)}` : ''].filter(Boolean).join(' · ')}
            </p>
          )}
          {c.fixed && <p className="text-xs text-slate-500">{c.fixed}</p>}
          {c.why && <p className="text-xs text-slate-500">{c.why}</p>}
        </div>
        {busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-400" /> : c.href && (
          <Link href={c.href} aria-label={`Отвори: ${c.title}`} className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <ChevronRight className="h-4 w-4" />
          </Link>
        )}
      </div>

      {movable && !picking && (
        <Button type="button" variant="ghost" size="sm" className="mt-1 h-8 w-full gap-1.5 text-slate-600" disabled={busy} onClick={() => setPicking(true)}>
          <ArrowRightLeft className="h-3.5 w-3.5" />Премести
        </Button>
      )}
      {picking && (
        <div className="mt-2 space-y-1.5">
          <label className="sr-only" htmlFor={`mv-${c.key}`}>При кого</label>
          <select id={`mv-${c.key}`} value={to} onChange={e => setTo(e.target.value)} className="h-9 w-full rounded-lg border bg-white px-2 text-sm">
            <option value="">При кого?</option>
            {c.owner !== NOBODY && c.may(NOBODY) && <option value={NOBODY}>Никой (освободи я)</option>}
            {GROUPS.map(g => {
              const list = targets.filter(p => p.group === g)
              return list.length ? (
                <optgroup key={g} label={GROUP_LABEL[g]}>
                  {list.map(p => <option key={p.id} value={p.id}>{p.name}{p.place !== GROUP_LABEL[g] ? ` · ${p.place}` : ''}</option>)}
                </optgroup>
              ) : null
            })}
          </select>
          {!c.manualId && <p className="text-xs text-slate-500">Само хората, които може да я вършат.</p>}
          <div className="flex gap-2">
            <Button type="button" size="sm" className="h-9 flex-1" disabled={busy || !to} onClick={() => { onMove(to); setPicking(false); setTo('') }}>Премести</Button>
            <Button type="button" variant="ghost" size="sm" className="h-9" onClick={() => { setPicking(false); setTo('') }}>Отказ</Button>
          </div>
        </div>
      )}
    </li>
  )
}

const initials = (name: string) => name.split(/\s+/).filter(w => /^\p{L}/u.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '·'
