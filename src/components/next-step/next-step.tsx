'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { ArrowRight, BellRing, CheckCircle2, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { isEmpty, type NextStepInfo } from '@/lib/next-step/types'
import type { Waiting, WaitingTop } from '@/lib/tasks/waiting'

/**
 * „Какво следва“ (Владимир, 2026-12-11): after a step, a window says what
 * happens next, who does it and what is expected from the person, so nobody
 * has to guess the process. One window for the whole app, mounted once in the
 * app shell, so it stays up when the screen changes after the step.
 *
 * From any screen, once the step succeeded:
 *
 *   afterStep('packed', { id: shipmentId })     // the server reads what is next
 *   showNextStep(afterRequest({ products, units })) // the screen knows it already
 *
 * New flows: add a builder to src/lib/next-step/build.ts (and, when it needs
 * the database, a case to src/lib/next-step/load.ts), then call one of these
 * two. Neither ever throws or blocks the step: a failed read shows nothing.
 *
 * The window also names the next task waiting for the person („Чака ви още“,
 * the same as the strip on top), and a person can turn it off for one kind of
 * step on their device („Не показвай повече за тази стъпка“).
 */

const HIDDEN_KEY = 'prody.next-step.hidden'

let current: NextStepInfo | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const l of listeners) l()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function hiddenKinds(): string[] {
  try {
    const raw = window.localStorage.getItem(HIDDEN_KEY)
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter(x => typeof x === 'string') : []
  } catch {
    return []
  }
}

function setHidden(kind: string, hide: boolean) {
  try {
    const list = new Set(hiddenKinds())
    if (hide) list.add(kind)
    else list.delete(kind)
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify([...list]))
  } catch {
    // Private mode or full storage: the window just keeps showing.
  }
}

/** Shows the window again for every kind of step on this device. */
export function showAllNextSteps() {
  try { window.localStorage.removeItem(HIDDEN_KEY) } catch { /* nothing to undo */ }
}

/** Shows „Какво следва“ with words the screen already has. */
export function showNextStep(info: NextStepInfo | null | undefined) {
  if (!info || typeof window === 'undefined') return
  if (hiddenKinds().includes(info.kind)) return
  current = info
  emit()
}

type ServerKind = 'delivery-saved' | 'labelled' | 'trip-created' | 'packed' | 'trip-sent' | 'handover-set' | 'store-accepted' | 'collected'

/**
 * Asks the server what follows a step it can read (GET /api/next-step), then
 * shows it. Call right after the step succeeded, before or after a router.push.
 */
export function afterStep(kind: ServerKind, opts: { id?: string | null; params?: Record<string, string | number> } = {}) {
  if (typeof window === 'undefined' || hiddenKinds().includes(kind)) return
  const sp = new URLSearchParams({ kind })
  if (opts.id) sp.set('id', opts.id)
  for (const [k, v] of Object.entries(opts.params ?? {})) sp.set(k, String(v))
  fetch(`/api/next-step?${sp}`, { cache: 'no-store' })
    .then(r => (r.status === 200 ? r.json() : null))
    .then((info: NextStepInfo | null) => { if (info && typeof info.title === 'string') showNextStep(info) })
    .catch(() => {})
}

function useCurrent() {
  return useSyncExternalStore(subscribe, () => current, () => null)
}

function close() {
  current = null
  emit()
}

/** The person's next waiting task, to name under the steps. */
function useWaitingTop(info: NextStepInfo | null, area: 'admin' | 'seller' | undefined) {
  const [top, setTop] = useState<{ for: NextStepInfo; top: WaitingTop | null } | null>(null)
  useEffect(() => {
    if (!info || !area) return
    const ctl = new AbortController()
    fetch(`/api/tasks/waiting?area=${area}`, { signal: ctl.signal, cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((w: Waiting | null) => setTop({ for: info, top: w?.top ?? null }))
      .catch(() => {})
    return () => ctl.abort()
  }, [info, area])
  return top && top.for === info ? { ready: true, top: top.top } : { ready: !area, top: null }
}

function samePlace(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false
  return a.split('#')[0] === b.split('#')[0]
}

/** The waiting task is this same thing (or this screen): not worth repeating. */
function sameThing(top: WaitingTop, info: NextStepInfo, pathname: string) {
  if (samePlace(top.href, info.action?.href)) return true
  if (top.href && top.href.split(/[?#]/)[0] === pathname) return true
  return (info.related ?? []).some(k => top.key === k || top.key.startsWith(k))
}

export function NextStepHost({ area }: { area?: 'admin' | 'seller' }) {
  const info = useCurrent()
  const pathname = usePathname()
  const waiting = useWaitingTop(info, area)
  // The tick belongs to the window it was ticked in, not to the next one.
  const [hideFor, setHideFor] = useState<NextStepInfo | null>(null)
  const hide = !!info && hideFor === info

  const more = info && waiting.top && !sameThing(waiting.top, info, pathname) ? waiting.top : null
  // A step that ends its process: only worth a window when something else waits.
  const empty = !!info && isEmpty(info)
  const drop = empty && waiting.ready && !more
  useEffect(() => { if (drop) close() }, [drop])

  if (!info || drop || (empty && !waiting.ready)) return null

  function finish() {
    if (hide && info) setHidden(info.kind, true)
    close()
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) finish() }}>
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-md" data-testid="next-step">
        <div className="flex items-start gap-3 border-b px-5 pb-3 pt-5 pr-10">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" aria-hidden />
          <div className="min-w-0">
            <DialogTitle className="text-lg leading-snug">{info.title}</DialogTitle>
            <DialogDescription className={cn('mt-0.5 text-sm text-slate-600', !info.done && 'sr-only')}>
              {info.done || 'Какво следва след тази стъпка'}
            </DialogDescription>
          </div>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {info.next.length > 0 && (
            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Какво следва</h3>
              <ol className="space-y-1.5">
                {info.next.map((l, i) => (
                  <li key={i} className={cn('flex gap-2.5 rounded-lg px-2.5 py-2 text-sm', l.you ? 'bg-blue-50' : 'bg-slate-50')}>
                    <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                      l.you ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700')}>{i + 1}</span>
                    <span className="min-w-0">
                      <span className="font-semibold text-slate-900">{l.who}</span>{' '}
                      <span className="text-slate-700">{l.what}</span>
                      {l.you && l.who !== 'Вие' && <span className="ml-1.5 whitespace-nowrap rounded-full bg-blue-100 px-1.5 py-px text-[11px] font-medium text-blue-800">вие</span>}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {(info.next.length > 0 || info.expected) && (
            <section className={cn('rounded-lg border px-3 py-2.5 text-sm', info.expected ? 'border-blue-200 bg-blue-50 text-blue-950' : 'border-slate-200 bg-white text-slate-700')}>
              <span className="font-semibold">От вас: </span>
              {info.expected ?? 'нищо повече не се иска.'}
            </section>
          )}

          {info.note && (
            <p className="flex items-start gap-1.5 text-sm text-slate-600">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              <span>{info.note}</span>
            </p>
          )}

          {more && (
            <section className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-sm text-amber-950">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-800">
                <BellRing className="h-3.5 w-3.5" aria-hidden />Чака ви още
              </p>
              <p className="mt-0.5 font-medium">{more.title}</p>
              {more.href && (
                <Link href={more.href} onClick={finish} className="mt-1 inline-flex items-center gap-1 font-semibold text-amber-900 underline-offset-2 hover:underline">
                  {more.cta || 'Отвори'}<ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </section>
          )}
        </div>

        <div className="space-y-3 border-t px-5 py-3">
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={hide} onChange={e => setHideFor(e.target.checked ? info : null)} />
            Знам го, не показвай повече за тази стъпка
          </label>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant={info.action ? 'outline' : 'default'} onClick={finish}>Разбрах</Button>
            {info.action && (
              <Button asChild>
                <Link href={info.action.href} onClick={finish}>{info.action.label}<ArrowRight className="ml-1.5 h-4 w-4" /></Link>
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const noop = () => () => {}

/**
 * On „Задачи“: when a person hid the window for some steps, a quiet line to
 * bring it back (on this device).
 */
export function NextStepReset() {
  const stored = useSyncExternalStore(noop, () => window.localStorage.getItem(HIDDEN_KEY) ?? '', () => '')
  const [cleared, setCleared] = useState(false)
  let count = 0
  try { count = stored ? (JSON.parse(stored) as unknown[]).length : 0 } catch { count = 0 }
  if (cleared || count === 0) return null
  return (
    <p className="text-center text-xs text-slate-500">
      Скрили сте „Какво следва“ за {count === 1 ? '1 стъпка' : `${count} стъпки`} на това устройство.{' '}
      <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline"
        onClick={() => { showAllNextSteps(); setCleared(true) }}>Покажи пак</button>
    </p>
  )
}
