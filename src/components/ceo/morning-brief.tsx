'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  AlarmClock,
  AlertTriangle,
  BellRing,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Hourglass,
  Inbox,
  PackageX,
  Plus,
  Truck,
  UserCheck,
  X,
  UserPlus,
  Users,
} from 'lucide-react'
import type { BriefData, BriefManual, BriefTask } from '@/lib/ceo/brief-data'
import { GROUP_LABEL, type WorkGroup } from '@/lib/ceo/workload'
import { dueText, hoursText } from '@/lib/ceo/manual-tasks'
import { ManualTaskDialog } from './manual-task-dialog'
import type { Task } from '@/lib/deliveries/tasks'
import { remindedText } from '@/lib/ceo/brief'
import { TASK_LABEL, formatHours } from '@/lib/ceo/tasks-report'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * The CEO's morning brief on „Развитие“ (Владимир, 2026-12-04): what waits for
 * them, what is late and who has it, what nobody took, what stands still, and
 * who filed and did what since yesterday. Late tasks are reminded every
 * morning by themselves; „Напомни“ does it now, „Възложи“ gives it to someone.
 *
 * Layout: four numbers on top (each jumps to its block); then on a computer two
 * columns — what to act on (left), what to know (right); on a phone one column.
 */

const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`
type IconT = React.ComponentType<{ className?: string }>

export function MorningBrief({ data, waiting }: { data: BriefData; waiting: Task[] }) {
  const stuck = data.noDriver.length + data.requests.length + data.stale.length
  const [giving, setGiving] = useState<{ personId?: string } | null>(null)
  const give = (personId?: string) => setGiving({ personId })

  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Накратко">
        <Stat href="#brief-you" icon={Inbox} label="Чака Вас" n={waiting.length} tone={waiting.length ? 'amber' : 'ok'} />
        <Stat href="#brief-late" icon={AlarmClock} label="Закъснява" n={data.late.length} tone={data.late.length ? 'red' : 'ok'} />
        <Stat href="#brief-free" icon={UserPlus} label="Непоети" n={data.unowned.length} tone={data.unowned.length ? 'amber' : 'ok'} />
        <Stat href="#brief-stuck" icon={Hourglass} label="Застоява" n={stuck} tone={stuck ? 'amber' : 'ok'} />
      </ul>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Card id="brief-you" icon={Inbox} title="Чака Вас" count={waiting.length} tone="amber"
            empty={waiting.length === 0 ? 'Нищо не чака Вашето решение.' : undefined}>
            <ul className="divide-y">{waiting.map(t => <ForYouRow key={t.key} t={t} />)}</ul>
          </Card>

          <Card id="brief-late" icon={AlarmClock} title="Закъснява" count={data.late.length} tone="red"
            hint="Всяка сутрин в 7:00 който я има получава напомняне. Ако никой не я е поел — целият екип."
            error={data.tasksError} empty={data.late.length === 0 ? 'Всичко е в срок.' : undefined}>
            <ul className="divide-y">{data.late.map(t => <TaskRow key={t.key} t={t} data={data} />)}</ul>
          </Card>

          <Card id="brief-free" icon={UserPlus} title="Непоети" count={data.unowned.length} tone="amber"
            hint="Още са в срок, но никой не ги е поел. Дайте ги на някого."
            empty={data.unowned.length === 0 ? 'Всяка задача е на нечие име.' : undefined}>
            <ul className="divide-y">{data.unowned.map(t => <TaskRow key={t.key} t={t} data={data} />)}</ul>
          </Card>

          <Card id="brief-given" icon={ClipboardList} title="Възложени задачи" count={data.manual.length} tone="slate"
            hint="Работа, която приложението не брои само. Минат ли срока, в 7:00 човекът получава напомняне."
            error={data.manualError}
            empty={data.manual.length === 0 ? 'Няма дадени задачи. „Нова задача“ дава работа по друг повод, с оценка на времето.' : undefined}
            action={!data.manualError && (
              <Button type="button" size="sm" className="h-9 gap-1.5" onClick={() => give()}><Plus className="h-4 w-4" />Нова задача</Button>
            )}>
            <ul className="divide-y">{data.manual.map(m => <ManualRow key={m.id} m={m} data={data} />)}</ul>
          </Card>
        </div>

        <div className="space-y-4 lg:col-span-2">
          <Card id="brief-idle" icon={UserCheck} title="Свободни сега" count={data.free.length} tone="slate"
            hint="Нищо не е на тяхно име: нито поета задача, нито курс, нито дадена задача."
            error={data.tasksError}
            empty={data.free.length === 0 ? 'Всеки има нещо на свое име.' : undefined}>
            <FreeList data={data} onGive={data.manualError ? undefined : give} />
          </Card>

          <Card id="brief-stuck" icon={Hourglass} title="Застоява" count={stuck} tone="amber"
            empty={stuck === 0 ? 'Нищо не стои без ход.' : undefined}>
            <ul className="divide-y">
              {data.noDriver.map(t => (
                <InfoRow key={t.key} icon={Truck} href={t.href} title={t.title} text={`Опакован, няма шофьор от ${formatHours(t.waited)}`} />
              ))}
              {data.requests.map(r => (
                <InfoRow key={r.storeId} icon={ClipboardList} href="/requests" title={`Заявки от ${r.name}`}
                  text={`${r.count} ${r.count === 1 ? 'чака' : 'чакат'} отговор повече от ден`} />
              ))}
              {data.stale.length > 0 && (
                <li className="px-4 py-3">
                  <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                    <PackageX className="h-4 w-4 text-slate-500" />Стока без продажба над {data.staleDays} дни
                  </p>
                  <ul className="mt-2 space-y-1">
                    {data.stale.map(s => (
                      <li key={s.storeId} className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-slate-700">{s.name} <span className="text-slate-500">· {s.count} прод.</span></span>
                        <span className="shrink-0 font-semibold tabular-nums text-slate-900">{eur(s.value)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-slate-500">По покупна цена. Кои точно — по-долу, в „Какво застоява“.</p>
                </li>
              )}
            </ul>
          </Card>

          <Card icon={Users} title="Вчера и днес" count={data.acts.length} tone="slate" hint="Кой какво е подал и свършил."
            empty={data.acts.length === 0 ? 'Няма записани заявки, сигнали и стъпки по доставките.' : undefined}>
            <ul className="divide-y">
              {data.acts.map(a => (
                <li key={a.userId} className="flex items-start gap-3 px-4 py-2.5">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-700" aria-hidden>
                    {initials(a.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900">{a.name}</p>
                    <p className="text-sm text-slate-600">{a.text}</p>
                  </div>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <ManualTaskDialog open={giving !== null} onOpenChange={o => { if (!o) setGiving(null) }}
        people={data.people} personId={giving?.personId} today={data.today} />
    </div>
  )
}

function FreeList({ data, onGive }: { data: BriefData; onGive?: (id: string) => void }) {
  const groups = (['office', 'stores', 'admins'] as WorkGroup[]).map(g => ({ g, rows: data.free.filter(p => p.group === g) })).filter(x => x.rows.length)
  return (
    <div className="divide-y">
      {groups.map(({ g, rows }) => (
        <div key={g} className="px-4 py-2.5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{GROUP_LABEL[g]}</p>
          <ul className="mt-1">
            {rows.map(p => (
              <li key={p.id} className="flex items-center gap-3 py-1.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-xs font-semibold text-emerald-800" aria-hidden>{initials(p.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-slate-900">{p.name}</span>
                  {p.place !== GROUP_LABEL[g] && <span className="block truncate text-xs text-slate-500">{p.place}</span>}
                </span>
                {onGive && (
                  <Button type="button" variant="outline" size="sm" className="h-9 shrink-0 gap-1" onClick={() => onGive(p.id)} aria-label={`Дай задача на ${p.name}`}>
                    <Plus className="h-4 w-4" />Задача
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function ManualRow({ m, data }: { m: BriefManual; data: BriefData }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const reminded = remindedText(m.reminded, data.today, data.since)
  const now = Date.now()

  async function post(url: string, body: object, ok: string) {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      setMsg(res.ok ? { ok: true, text: ok } : { ok: false, text: json.error || 'Не мина. Опитайте пак.' })
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setMsg({ ok: false, text: 'Няма връзка. Опитайте пак.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{m.assignee}</span>
        {m.dueAt && (
          <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold',
            m.overdue ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-700')}>
            {m.overdue && <AlarmClock className="h-3.5 w-3.5" />}{m.overdue ? 'Срокът беше' : 'До'} {dueText(m.dueAt, now)}
          </span>
        )}
        {m.estimate != null && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-900">около {hoursText(m.estimate)}</span>}
      </div>
      <p className="mt-1 font-semibold leading-snug text-slate-900 break-words">{m.title}</p>
      {m.note && <p className="text-sm text-slate-600 break-words">{m.note}</p>}
      {reminded && <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500"><BellRing className="h-3.5 w-3.5 shrink-0" />{reminded}</p>}
      <div className="mt-2.5 flex gap-2">
        <Button type="button" variant="outline" size="sm" className="h-9 flex-1 gap-1.5 sm:flex-none" disabled={busy}
          onClick={() => post('/api/ceo/remind', { kind: 'manual', ref: m.id }, `Напомнено на ${m.assignee}.`)}>
          <BellRing className="h-4 w-4" />Напомни
        </Button>
        {sure ? (
          <Button type="button" variant="destructive" size="sm" className="h-9 flex-1 gap-1.5 sm:flex-none" disabled={busy}
            onClick={() => post(`/api/ceo/manual-tasks/${m.id}/cancel`, {}, 'Отменена. Махната е от „Задачи“ на човека.')}>
            <X className="h-4 w-4" />Да, отмени я
          </Button>
        ) : (
          <Button type="button" variant="ghost" size="sm" className="h-9 flex-1 gap-1.5 text-slate-600 sm:flex-none" disabled={busy} onClick={() => setSure(true)}>
            <X className="h-4 w-4" />Отмени
          </Button>
        )}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={cn('mt-1.5 text-sm', msg.ok ? 'text-emerald-700' : 'text-red-700')}>{msg.text}</p>}
    </li>
  )
}

const initials = (name: string) => name.split(/\s+/).filter(w => /^\p{L}/u.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '·'

const TONE = {
  red: { num: 'text-red-700', icon: 'bg-red-100 text-red-700' },
  amber: { num: 'text-amber-700', icon: 'bg-amber-100 text-amber-800' },
  slate: { num: 'text-slate-900', icon: 'bg-slate-100 text-slate-700' },
  ok: { num: 'text-emerald-700', icon: 'bg-emerald-50 text-emerald-700' },
}

function Stat({ href, icon: Icon, label, n, tone }: { href: string; icon: IconT; label: string; n: number; tone: keyof typeof TONE }) {
  return (
    <li>
      <a href={href} className="flex h-full items-center gap-3 rounded-xl border bg-white p-3 shadow-sm transition hover:border-slate-300">
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full', TONE[tone].icon)}><Icon className="h-5 w-5" /></span>
        <span className="min-w-0">
          <span className={cn('block text-2xl font-bold leading-none tabular-nums', TONE[tone].num)}>{n}</span>
          <span className="mt-1 block text-sm leading-tight text-slate-600">{label}</span>
        </span>
      </a>
    </li>
  )
}

function Card({ id, icon: Icon, title, count, tone, hint, error, empty, action, children }: {
  id?: string
  action?: ReactNode
  icon: IconT
  title: string
  count: number
  tone: keyof typeof TONE
  hint?: string
  error?: string | null
  empty?: string
  children: ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-20 overflow-hidden rounded-2xl border bg-white shadow-sm" aria-labelledby={id ? `${id}-t` : undefined}>
      <header className="flex items-center gap-2.5 border-b px-4 py-3">
        <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full', TONE[count ? tone : 'ok'].icon)}><Icon className="h-4 w-4" /></span>
        <h3 id={id ? `${id}-t` : undefined} className="flex-1 font-semibold text-slate-900">{title}</h3>
        {count > 0 && <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-semibold tabular-nums text-slate-700">{count}</span>}
        {action}
      </header>
      {hint && !error && !empty && <p className="border-b bg-slate-50/70 px-4 py-2 text-xs text-slate-500">{hint}</p>}
      {error ? <p className="px-4 py-3 text-sm text-amber-800">{error}</p>
        : empty ? <p className="px-4 py-3 text-sm text-emerald-700">{empty}</p>
        : children}
    </section>
  )
}

function ForYouRow({ t }: { t: Task }) {
  const Icon = t.icon === 'alert' ? AlertTriangle : CalendarDays
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          t.tone === 'problem' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-800')}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t.label}</p>
          <p className="font-semibold leading-snug text-slate-900 break-words">{t.title}</p>
          {t.when && <p className="text-sm text-slate-700">{t.when}</p>}
          {t.detail && <p className="text-sm text-slate-500">{t.detail}</p>}
          {t.href && t.cta && (
            <Link href={t.href} className={cn('mt-2 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg px-4 text-sm font-semibold text-white sm:w-auto',
              t.tone === 'problem' ? 'bg-red-600 hover:bg-red-700' : 'bg-amber-600 hover:bg-amber-700')}>
              {t.cta}<ChevronRight className="h-4 w-4" />
            </Link>
          )}
        </div>
      </div>
    </li>
  )
}

function InfoRow({ icon: Icon, href, title, text }: { icon: IconT; href: string; title: string; text: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
        <Icon className="h-4 w-4 shrink-0 text-amber-700" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-slate-900 break-words">{title}</span>
          <span className="block text-sm text-slate-600">{text}</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
      </Link>
    </li>
  )
}

function TaskRow({ t, data }: { t: BriefTask; data: BriefData }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [who, setWho] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const reminded = remindedText(t.reminded, data.today, data.since)

  async function post(url: string, body: object, ok: (json: any) => string) {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = await res.json().catch(() => ({}))
      setMsg(res.ok ? { ok: true, text: ok(json) } : { ok: false, text: json.error || 'Не мина. Опитайте пак.' })
      if (res.ok || res.status === 409) router.refresh()
      if (res.ok) setPicking(false)
    } catch {
      setMsg({ ok: false, text: 'Няма връзка. Опитайте пак.' })
    } finally {
      setBusy(false)
    }
  }

  const remind = () => post('/api/ceo/remind', { kind: t.kind, ref: t.ref },
    j => `Напомнено на ${(j.names as string[] | undefined)?.join(', ') || 'екипа'}.`)
  const assign = () => who && post('/api/ceo/assign', { kind: t.kind, ref: t.ref, userId: who },
    j => `Възложено на ${j.name || 'избрания'}. Получи известие.`)

  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">{TASK_LABEL[t.kind]}</span>
            {t.over != null ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">
                <AlarmClock className="h-3.5 w-3.5" />+{formatHours(t.over)} след срока
              </span>
            ) : (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">чака от {formatHours(t.waited)}</span>
            )}
          </div>
          <p className="mt-1 font-semibold leading-snug text-slate-900 break-words">{t.title}</p>
          <p className="text-sm text-slate-600">
            Чака: <span className="font-medium text-slate-900">{t.waitsFor}</span>
            {t.deadline != null && <span className="whitespace-nowrap"> · срок {formatHours(t.deadline)}</span>}
          </p>
          {reminded && <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500"><BellRing className="h-3.5 w-3.5 shrink-0" />{reminded}</p>}
        </div>
        <Link href={t.href} aria-label={`Отвори: ${t.title}`} title="Отвори"
          className="-mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <ChevronRight className="h-5 w-5" />
        </Link>
      </div>

      {!picking && (
        <div className="mt-2.5 flex gap-2">
          <Button type="button" variant="outline" size="sm" className="h-9 flex-1 gap-1.5 sm:flex-none" disabled={busy} onClick={remind}>
            <BellRing className="h-4 w-4" />Напомни
          </Button>
          {t.candidates.length > 0 && (
            <Button type="button" variant="outline" size="sm" className="h-9 flex-1 gap-1.5 sm:flex-none" disabled={busy} onClick={() => setPicking(true)}>
              <UserPlus className="h-4 w-4" />{t.ownerId ? 'Възложи на друг' : 'Възложи'}
            </Button>
          )}
        </div>
      )}

      {picking && (
        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="sr-only" htmlFor={`who-${t.key}`}>На кого</label>
          <select id={`who-${t.key}`} value={who} onChange={e => setWho(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-lg border bg-white px-2 text-sm">
            <option value="">На кого?</option>
            {t.candidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="flex gap-2">
            <Button type="button" size="sm" className="h-9 flex-1" disabled={busy || !who} onClick={assign}>Възложи</Button>
            <Button type="button" variant="ghost" size="sm" className="h-9" disabled={busy} onClick={() => setPicking(false)}>Отказ</Button>
          </div>
        </div>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={cn('mt-1.5 text-sm', msg.ok ? 'text-emerald-700' : 'text-red-700')}>{msg.text}</p>}
    </li>
  )
}
