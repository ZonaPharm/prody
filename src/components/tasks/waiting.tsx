'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlarmClock, AlertTriangle, ArrowRight, BellRing, ListChecks } from 'lucide-react'
import { cn } from '@/lib/utils'
import { shortCta, type Waiting, type WaitingTop } from '@/lib/tasks/waiting'

/**
 * „Чака те“ on top of every screen: the most urgent task for this person with
 * its button, and how many more wait. The count stays until the task is done.
 * Asked again on every screen change, when the tab comes back to the front and
 * every two minutes, so a shipment sent from Офис shows up without a reload.
 */

export type WaitingSource = { area: 'admin' | 'seller'; href: string }

const EVERY_MS = 2 * 60 * 1000

export function useWaiting(source: WaitingSource | undefined, pathname: string): Waiting | null {
  const [data, setData] = useState<Waiting | null>(null)
  const area = source?.area
  const busy = useRef<AbortController | null>(null)

  const load = useCallback(() => {
    if (!area) return
    busy.current?.abort()
    const ctl = new AbortController()
    busy.current = ctl
    fetch(`/api/tasks/waiting?area=${area}`, { signal: ctl.signal, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((w: Waiting | null) => { if (w && typeof w.count === 'number') setData(w) })
      .catch(() => {})
  }, [area])

  // Every screen change (and the first one).
  useEffect(() => { load() }, [load, pathname])

  useEffect(() => {
    if (!area) return
    const tick = () => { if (document.visibilityState === 'visible') load() }
    const timer = setInterval(tick, EVERY_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
      busy.current?.abort()
    }
  }, [area, load])

  return data
}

const TONE: Record<WaitingTop['tone'], { box: string; icon: string; label: string; button: string }> = {
  problem: { box: 'border-red-200 bg-red-50', icon: 'bg-red-100 text-red-700', label: 'text-red-700', button: 'bg-red-600 text-white hover:bg-red-700' },
  late: { box: 'border-amber-300 bg-amber-50', icon: 'bg-amber-100 text-amber-800', label: 'text-amber-800', button: 'bg-amber-600 text-white hover:bg-amber-700' },
  do: { box: 'border-blue-200 bg-blue-50', icon: 'bg-blue-100 text-blue-700', label: 'text-blue-700', button: 'bg-blue-600 text-white hover:bg-blue-700' },
}

const ICON: Record<WaitingTop['tone'], React.ComponentType<{ className?: string }>> = {
  problem: AlertTriangle,
  late: AlarmClock,
  do: BellRing,
}

function pathOf(href: string) {
  return href.split(/[?#]/)[0]
}

function onPage(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + '/')
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`
}

export function WaitingStrip({ waiting, tasksHref, pathname, className }: {
  waiting: Waiting | null
  tasksHref: string
  pathname: string
  className?: string
}) {
  if (!waiting || onPage(pathname, tasksHref)) return null
  const { count, top, unread } = waiting

  if (!top) {
    if (!unread) return null
    return (
      <Link
        href={tasksHref}
        className={cn('mb-4 flex items-center gap-2.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900 hover:bg-blue-100', className)}
      >
        <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-blue-600" aria-hidden />
        <span className="min-w-0 flex-1 font-medium">{plural(unread, 'ново известие', 'нови известия')}</span>
        <span className="inline-flex items-center gap-1 font-semibold">Виж<ArrowRight className="h-4 w-4" /></span>
      </Link>
    )
  }

  // Already on the screen of that task: the strip would only repeat it.
  if (count === 1 && top.href && onPage(pathname, pathOf(top.href))) return null

  const tone = TONE[top.tone]
  const Icon = ICON[top.tone]
  const more = count - 1
  const head = top.tone === 'problem' ? 'Спешно' : top.tone === 'late' ? 'Закъснява' : 'Чака те'

  return (
    <div role="status" aria-live="polite" className={cn('mb-4 rounded-xl border px-3 py-2.5 shadow-sm', tone.box, className)}>
      <div className="flex items-center gap-3">
        <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', tone.icon)}>
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={cn('text-xs font-semibold uppercase tracking-wide', tone.label)}>
            {head}{top.when ? <span className="font-medium normal-case tracking-normal"> · {top.when}</span> : null}
          </p>
          <p className="text-sm font-semibold leading-snug text-slate-900 line-clamp-2 sm:truncate">{top.title}</p>
        </div>
        {/* A card without its own screen (a task the CEO gave) is done on Задачи. */}
        <Link
          href={top.href ?? tasksHref}
          className={cn('inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold', tone.button)}
        >
          <span className="hidden sm:inline">{(top.href && top.cta) || 'Отвори'}</span>
          <span className="sm:hidden">{top.href ? shortCta(top.cta) : 'Отвори'}</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
      {(more > 0 || unread > 0) && (
        <Link
          href={tasksHref}
          className="mt-2 flex items-center gap-1.5 border-t border-black/5 pt-2 text-sm font-medium text-slate-700 hover:text-slate-900 sm:ml-12"
        >
          <ListChecks className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {more > 0 ? `Още ${plural(more, 'задача', 'задачи')}` : null}
            {more > 0 && unread > 0 ? ' и ' : null}
            {unread > 0 ? plural(unread, 'ново известие', 'нови известия') : null}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold">Всички<ArrowRight className="h-4 w-4" /></span>
        </Link>
      )}
    </div>
  )
}
