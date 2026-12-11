import Link from 'next/link'
import {
  AlarmClock,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CalendarDays,
  Inbox,
  Package,
  Route,
  Store,
  Tag,
  Truck,
  UserCheck,
  UserRound,
  Video,
} from 'lucide-react'
import type { Task, TaskIcon, TaskTone } from '@/lib/deliveries/tasks'
import type { NotificationRow } from '@/lib/deliveries/tasks-data'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { MarkRead } from './mark-read'
import { AUTO_TEXT, ClaimControl } from './claim-control'
import { ManualDone } from './manual-done'
import { NextStepReset } from '@/components/next-step/next-step'
import { Empty, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'

/**
 * "Задачи": the person's own cards, most urgent first, each with one button;
 * then what is coming to them; then their notifications. Same screen for
 * every role, the cards differ (src/lib/deliveries/tasks.ts).
 */

const ICON: Record<TaskIcon, React.ComponentType<{ className?: string }>> = {
  truck: Truck,
  package: Package,
  tag: Tag,
  inbox: Inbox,
  alert: AlertTriangle,
  route: Route,
  user: UserRound,
  store: Store,
  calendar: CalendarDays,
  video: Video,
}

const TONE: Record<TaskTone, { card: string; icon: string; button: string; label: string }> = {
  problem: { card: 'border-red-200', icon: 'bg-red-100 text-red-700', button: 'bg-red-600 text-white', label: 'text-red-700' },
  late: { card: 'border-amber-300', icon: 'bg-amber-100 text-amber-800', button: 'bg-amber-600 text-white', label: 'text-amber-800' },
  do: { card: 'border-slate-200', icon: 'bg-primary/10 text-primary', button: 'bg-primary text-primary-foreground', label: 'text-primary' },
  coming: { card: 'border-slate-200', icon: 'bg-emerald-50 text-emerald-700', button: 'bg-white text-slate-900 border', label: 'text-emerald-700' },
}

export function TasksView({ tasks, notifications, intro, me }: {
  tasks: Task[]
  notifications: NotificationRow[]
  intro?: string
  /** The person looking: their own taken tasks say „Поета от теб“. */
  me: string
}) {
  const now = tasks.filter(t => t.tone !== 'coming')
  const coming = tasks.filter(t => t.tone === 'coming')
  const unread = notifications.filter(n => !n.read_at).map(n => n.id)

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title="Задачи" intro={intro ?? 'Какво чака теб сега и какво идва към теб.'} />

      <section className="space-y-3" aria-labelledby="tasks-now">
        <SectionTitle count={now.length ? `${now.length}` : undefined}><span id="tasks-now">За теб сега</span></SectionTitle>
        {now.length === 0 ? (
          <Note tone="success">Няма какво да правиш сега.</Note>
        ) : (
          <ul className="space-y-3">{now.map(t => <TaskCard key={t.key} task={t} me={me} />)}</ul>
        )}
      </section>

      {coming.length > 0 && (
        <section className="space-y-3" aria-labelledby="tasks-coming">
          <SectionTitle><span id="tasks-coming">Идва и предстои</span></SectionTitle>
          <ul className="space-y-3">{coming.map(t => <TaskCard key={t.key} task={t} me={me} />)}</ul>
        </section>
      )}

      <section className="space-y-3" aria-labelledby="tasks-news">
        <SectionTitle count={unread.length ? `${unread.length} нови` : undefined}><span id="tasks-news">Известия</span></SectionTitle>
        {notifications.length === 0 ? (
          <Empty className="rounded-xl border bg-white">Още няма известия.</Empty>
        ) : (
          <ul className="divide-y rounded-xl border bg-white">
            {notifications.map(n => <NotificationItem key={n.id} n={n} />)}
          </ul>
        )}
        <MarkRead ids={unread} />
      </section>

      <NextStepReset />
    </div>
  )
}

export function TaskCard({ task, me }: { task: Task; me?: string }) {
  const Icon = ICON[task.icon]
  const tone = TONE[task.tone]
  return (
    <li className={cn('rounded-xl border bg-white p-4 shadow-sm', tone.card)}>
      <div className="flex gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full', tone.icon)}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className={cn('text-xs font-semibold uppercase tracking-wide', tone.label)}>{task.label}</p>
          <p className="text-base font-semibold leading-snug text-slate-900 break-words">{task.title}</p>
          {(task.when || task.overdue) && (
            <div className="flex flex-wrap gap-1.5">
              {task.when && (
                <p className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium',
                  task.tone === 'late' ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-800')}>
                  <CalendarClock className="h-4 w-4" />{task.when}
                </p>
              )}
              {task.overdue && (
                <p className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-2.5 py-1 text-sm font-semibold text-red-800">
                  <AlarmClock className="h-4 w-4" />{task.overdue}
                </p>
              )}
            </div>
          )}
          {task.detail && <p className="text-sm text-slate-600">{task.detail}</p>}
          {task.items && task.items.length > 0 && (
            <ul className="mt-2 space-y-1 rounded-lg bg-slate-50 p-2.5 text-sm text-slate-700">
              {task.items.map((it, i) => <li key={i} className="break-words">{it}</li>)}
            </ul>
          )}
        </div>
      </div>
      {task.manual && me && <ManualDone id={task.manual.id} from={task.manual.from} className="mt-3 sm:ml-14" />}
      {task.claim && me && <ClaimControl claim={task.claim} me={me} task={{ title: task.title, href: task.href ?? null, cta: task.cta ?? null }} className="mt-3 sm:ml-14" />}
      {task.claim?.by && !me && (
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-sm text-slate-800 sm:ml-14">
          <UserCheck className="h-4 w-4" />{task.claim.auto ? AUTO_TEXT[task.claim.auto](task.claim.byName || '—') : `Поета от ${task.claim.byName || '—'}`}
        </p>
      )}
      {task.href && task.cta && (
        <Link
          href={task.href}
          className={cn('mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg text-sm font-semibold sm:ml-14 sm:w-auto sm:px-5 sm:inline-flex', tone.button)}
        >
          {task.cta}<ArrowRight className="h-4 w-4" />
        </Link>
      )}
    </li>
  )
}

function NotificationItem({ n }: { n: NotificationRow }) {
  const body = (
    <div className="flex gap-3 p-3">
      <span className={cn('mt-1 h-2.5 w-2.5 shrink-0 rounded-full', n.read_at ? 'bg-transparent' : 'bg-blue-600')} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={cn('text-sm break-words', n.read_at ? 'text-slate-700' : 'font-semibold text-slate-900')}>
          {!n.read_at && <span className="sr-only">Ново: </span>}{n.title}
        </p>
        {n.body && <p className="text-sm text-slate-600 break-words">{n.body}</p>}
        <Meta className="mt-0.5">{sofiaDateTime(n.created_at)}</Meta>
      </div>
      {n.link && <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" />}
    </div>
  )
  return <li>{n.link ? <Link href={n.link} className="block hover:bg-slate-50">{body}</Link> : body}</li>
}
