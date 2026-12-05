'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Loader2, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Empty, Meta, Note, SectionTitle } from '@/components/ui/text'
import { Fold } from '@/components/ui/fold'
import { cn } from '@/lib/utils'
import { PeriodBar } from './period-bar'
import { CeoInsightsSection } from '@/components/reports/ceo-insights-section'
import { matchPreset, presetRange, rangeError, rangeLabel, type PresetKey, type Range } from '@/lib/ceo/period'
import type { Sum } from '@/lib/ceo/period-sums'
import {
  TASK_FROM, TASK_KINDS, TASK_LABEL, TASK_TEAM, formatHours,
  type Deadlines, type LateTask, type TaskKind, type TaskReport,
} from '@/lib/ceo/tasks-report'
import { formatDeliveryNumber, formatShipmentNumber } from '@/lib/deliveries/format'
import { monthOf, type StorePlan } from '@/lib/ceo/plan'
import { addDays } from '@/lib/ceo/period'
import { hoursText } from '@/lib/ceo/manual-tasks'
import { GROUP_LABEL, doneText, type PersonLoad, type WorkGroup } from '@/lib/ceo/workload'

type Store = { id: string; name: string; slot: number; warehouse: boolean }
type Person = { id: string; name: string; roles: string[]; store_id: string | null; active: boolean }
type Data = {
  range: Range
  prev: Range
  stores: Store[]
  people: Person[]
  byStore: { total: Sum; rows: Record<string, Sum> }
  bySeller: { total: Sum; rows: Record<string, Sum> }
  /** Missing on an old server response. */
  workload?: PersonLoad[]
  deadlines: Deadlines
  tasks: TaskReport | null
  tasksError: string | null
  plan: { stores: Record<string, StorePlan>; total: StorePlan } | null
  planError: string | null
}

const TASK_SHORT: Record<TaskKind, string> = {
  label: 'етикети', pack: 'опаковане', send: 'изпращане', store: 'приемане', problem: 'проблеми',
}
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']
const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`
const pct = (v: number) => `${v.toLocaleString('bg-BG', { maximumFractionDigits: 1 })} %`
const KEY = 'prody_ceo_period'

function PctBadge({ value, title }: { value: number | null; title?: string }) {
  if (value == null) return <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600" title={title}><Minus className="h-3 w-3" aria-hidden />няма с какво</span>
  const flat = Math.abs(value) < 0.5
  const up = value > 0
  const Icon = flat ? Minus : up ? TrendingUp : TrendingDown
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums',
      flat ? 'bg-slate-100 text-slate-700' : up ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {flat ? 'без промяна' : `${up ? '+' : '−'}${pct(Math.abs(value))}`}
    </span>
  )
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="rounded-xl border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900 sm:text-2xl">{value}</div>
      {sub && <div className="mt-1">{sub}</div>}
    </div>
  )
}

function Figure({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-sm font-medium tabular-nums text-slate-900">{children}</div>
    </div>
  )
}

function taskHref(t: LateTask): string | undefined {
  if (t.kind === 'problem') return '/deliveries/problems'
  if (!t.link_id) return undefined
  return t.kind === 'label' ? `/deliveries/${t.link_id}` : `/deliveries/trips/${t.link_id}`
}

function taskTitle(t: LateTask): string {
  if (t.kind === 'label' || t.kind === 'problem') return t.ref_number ? `${TASK_LABEL[t.kind]} · ${formatDeliveryNumber(t.ref_number)}` : TASK_LABEL[t.kind]
  return `${TASK_LABEL[t.kind]} · ${formatShipmentNumber(t.ref_number)}`
}

function readSaved(today: string): Range {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const saved = JSON.parse(raw) as { preset?: PresetKey; from?: string; to?: string }
      if (saved.preset) return presetRange(saved.preset, today)
      if (saved.from && saved.to && !rangeError({ from: saved.from, to: saved.to }, today)) return { from: saved.from, to: saved.to }
    }
  } catch { /* no storage */ }
  return presetRange('month', today)
}

/**
 * „Развитие“ for one period the CEO picks (Владимир, 2026-12-03): the stores,
 * each employee's turnover and tasks, what is late now, and what sells where.
 */
export function PeriodBoard({ today }: { today: string }) {
  const [range, setRange] = useState<Range>(() => presetRange('month', today))
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const latest = useRef(0)

  // The remembered period, once in the browser.
  useEffect(() => { setRange(readSaved(today)) }, [today])

  const change = (r: Range) => {
    const bad = rangeError(r, today)
    if (bad) { setError(bad); return }
    setRange(r)
    try {
      const preset = matchPreset(r, today)
      localStorage.setItem(KEY, JSON.stringify(preset ? { preset } : r))
    } catch { /* no storage */ }
  }

  useEffect(() => {
    const id = ++latest.current
    setLoading(true)
    setError('')
    fetch(`/api/ceo/period?from=${range.from}&to=${range.to}`)
      .then(async r => {
        const d = await r.json()
        if (!r.ok) throw new Error(d.error || 'Грешка при зареждане')
        return d
      })
      .then(d => { if (id === latest.current) setData(d) })
      .catch(e => { if (id === latest.current) setError(e instanceof Error ? e.message : 'Грешка при зареждане') })
      .finally(() => { if (id === latest.current) setLoading(false) })
  }, [range])

  const reloadDeadlines = (deadlines: Deadlines) => {
    // New deadlines change what is late: read the period again.
    setData(d => (d ? { ...d, deadlines } : d))
    setRange(r => ({ ...r }))
  }

  const personName = (id: string | null | undefined) => (id && data?.people.find(p => p.id === id)?.name) || '—'
  const storeName = (id: string | null | undefined) => (id && data?.stores.find(s => s.id === id)?.name) || ''
  const dot = (id: string) => {
    const s = data?.stores.find(x => x.id === id)
    return s ? SERIES[s.slot % SERIES.length] : '#94a3b8'
  }
  const prevLabel = data ? `спрямо ${rangeLabel(data.prev)}` : ''

  return (
    <div className="space-y-8">
      <section className="space-y-3" aria-label="Период">
        <PeriodBar range={range} today={today} onChange={change} />
        <Meta>Периодът важи за всичко по-долу освен „Как се движат обектите“ (там са дните, седмиците и месеците до днес) и „Какво застоява“ (60 дни без продажба). Сравнението е с {data ? rangeLabel(data.prev) : 'предишния период'}.</Meta>
        {error && <Note tone="danger">{error}</Note>}
      </section>

      {!data && !error && (
        <Card><CardContent className="flex h-32 items-center justify-center text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />Зареждане…
        </CardContent></Card>
      )}

      {data && (
        <div className={cn('space-y-3', loading && 'opacity-60')}>
          {/* The whole chain for the period */}
          <section className="space-y-3">
            <SectionTitle count={rangeLabel(data.range)}>Общо за периода</SectionTitle>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Tile label="Оборот" value={eur(data.byStore.total.revenue)}
                sub={<PctBadge value={data.byStore.total.changePct} title={`${prevLabel}: ${eur(data.byStore.total.prevRevenue)}`} />} />
              <Tile label="Печалба" value={data.byStore.total.profit == null ? '—' : eur(data.byStore.total.profit)}
                sub={data.byStore.total.coverage != null && data.byStore.total.coverage < 99 ? <Meta>от {pct(data.byStore.total.coverage)} от оборота с покупна цена</Meta> : undefined} />
              <Tile label="Марж" value={data.byStore.total.marginPct == null ? '—' : pct(data.byStore.total.marginPct)} />
              <Tile label="Продадени" value={`${data.byStore.total.units.toLocaleString('bg-BG')} бр.`} />
            </div>
          </section>

          <PlanSection data={data} today={today} dot={dot} onSaved={() => setRange(r => ({ ...r }))} />

          {/* Stores */}
          <Fold id="ceo-stores" title="Обекти" hint="Оборот, печалба и марж по обект за периода.">
            <Card><CardContent className="divide-y p-0">
              {data.stores.filter(s => data.byStore.rows[s.id]).length === 0 ? <Empty>Няма продажби за периода.</Empty> :
                data.stores.filter(s => data.byStore.rows[s.id])
                  .sort((a, b) => data.byStore.rows[b.id].revenue - data.byStore.rows[a.id].revenue)
                  .map(s => {
                    const x = data.byStore.rows[s.id]
                    return (
                      <div key={s.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3 sm:px-4">
                        <Link href={`/sales?store=${s.id}&from=${data.range.from}&to=${data.range.to}`}
                          className="flex min-w-[9rem] flex-1 items-center gap-2 font-medium text-slate-900 hover:underline">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot(s.id) }} aria-hidden />
                          <span className="truncate">{s.name}</span>
                        </Link>
                        <Figure label="Оборот">{eur(x.revenue)} <PctBadge value={x.changePct} title={`${prevLabel}: ${eur(x.prevRevenue)}`} /></Figure>
                        <Figure label="Печалба">{x.profit == null ? '—' : eur(x.profit)}</Figure>
                        <Figure label="Марж">{x.marginPct == null ? '—' : pct(x.marginPct)}</Figure>
                        <Figure label="Бройки">{x.units.toLocaleString('bg-BG')}</Figure>
                      </div>
                    )
                  })}
            </CardContent></Card>
          </Fold>

          <PeopleSection data={data} prevLabel={prevLabel} storeName={storeName} />

          <TasksSection data={data} personName={personName} storeName={storeName} onDeadlines={reloadDeadlines} />

          <Fold id="ceo-insights" title="Какво се продава, от кого и какво стои" hint="Топ продукти, кой продава повече, застояла стока.">
            <CeoInsightsSection range={data.range} />
          </Fold>
        </div>
      )}
    </div>
  )
}

/**
 * Each employee, in two simple lists (Владимир, 2026-12-04: „много е
 * неразбираемо“): who sold how much, and who did how many delivery tasks and
 * how many of them on time. One number per person, a bar, one line in words.
 */
function PeopleSection({ data, prevLabel, storeName }: { data: Data; prevLabel: string; storeName: (id: string | null) => string }) {
  const [tab, setTab] = useState<'sales' | 'tasks' | 'load'>('sales')
  const byId = new Map(data.people.map(p => [p.id, p]))
  const sub = (id: string) => {
    const p = byId.get(id)
    return [p?.store_id ? storeName(p.store_id) : '', p && !p.active ? 'неактивен' : ''].filter(Boolean).join(' · ')
  }
  const name = (id: string) => byId.get(id)?.name ?? '—'

  const sales = Object.entries(data.bySeller.rows)
    .filter(([, s]) => s.revenue > 0)
    .sort((a, b) => b[1].revenue - a[1].revenue)
  const total = data.bySeller.total.revenue
  const top = sales[0]?.[1].revenue || 1

  const tasks = Object.entries(data.tasks?.people || {})
    .filter(([, t]) => t.done > 0 || t.assignedOpen > 0)
    .sort((a, b) => b[1].done - a[1].done || b[1].assignedOpen - a[1].assignedOpen)
  const noDeadlines = Object.keys(data.deadlines).length === 0

  return (
    <Fold id="ceo-people" title="Служители" hint="Продажби, задачи и натоварване на всеки.">
      <div className="inline-flex rounded-lg border bg-white p-0.5" role="tablist">
        {([['sales', 'Продажби'], ['tasks', 'Задачи'], ['load', 'Натоварване']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cn('h-9 rounded-md px-4 text-sm font-medium', tab === k ? 'bg-primary text-primary-foreground' : 'text-slate-700 hover:bg-slate-100')}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'load' ? (
        <WorkloadTab loads={data.workload || []} name={name} sub={sub} />
      ) : tab === 'sales' ? (
        <>
          <Meta>Колко е продал всеки за периода. Стрелката е промяната {prevLabel}.</Meta>
          <Card><CardContent className="divide-y p-0">
            {sales.length === 0 ? <Empty>Няма продажби за периода.</Empty> : sales.map(([id, s], i) => {
              const share = total > 0 ? Math.round((s.revenue / total) * 1000) / 10 : null
              return (
                <div key={id} className="space-y-2 px-3 py-3 sm:px-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 w-5 shrink-0 text-right text-sm tabular-nums text-slate-400">{i + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-900">{name(id)}</div>
                      {sub(id) && <Meta>{sub(id)}</Meta>}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-lg font-semibold tabular-nums text-slate-900">{eur(s.revenue)}</div>
                      <PctBadge value={s.changePct} title={`${prevLabel}: ${eur(s.prevRevenue)}`} />
                    </div>
                  </div>
                  <div className="ml-8 space-y-1">
                    <div className="h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (s.revenue / top) * 100)}%` }} />
                    </div>
                    <Meta>
                      {[share == null ? '' : `${pct(share)} от целия оборот`, `${s.units.toLocaleString('bg-BG')} бр.`,
                        s.profit == null ? '' : `печалба ${eur(s.profit)}`].filter(Boolean).join(' · ')}
                    </Meta>
                  </div>
                </div>
              )
            })}
          </CardContent></Card>
        </>
      ) : data.tasksError ? (
        <Note tone="warn">{data.tasksError}</Note>
      ) : (
        <>
          <Meta>
            Колко задачи от доставките е свършил всеки за периода и колко от тях навреме.
            Закъснялата задача се брои на този, който я е поел с „Поемам“.
          </Meta>
          {noDeadlines && <Note>Сроковете още не са зададени, затова няма „навреме“ и „закъсняла“. Задайте ги в „Срокове и закъснения“ по-долу.</Note>}
          <Card><CardContent className="divide-y p-0">
            {tasks.length === 0 ? <Empty>Няма свършени задачи за периода.</Empty> : tasks.map(([id, t]) => {
              const kinds = TASK_KINDS.filter(k => t.byKind[k]).map(k => `${TASK_SHORT[k]} ${t.byKind[k]}`).join(' · ')
              const sum = t.onTime + t.late + t.noDeadline || 1
              return (
                <div key={id} className="space-y-2 px-3 py-3 sm:px-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-900">{name(id)}</div>
                      {sub(id) && <Meta>{sub(id)}</Meta>}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-lg font-semibold tabular-nums text-slate-900">{t.done}</div>
                      <Meta>свършени</Meta>
                    </div>
                  </div>
                  {t.done > 0 && (
                    <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                      <div className="h-full bg-emerald-500" style={{ width: `${(t.onTime / sum) * 100}%` }} />
                      <div className="h-full bg-red-500" style={{ width: `${(t.late / sum) * 100}%` }} />
                      <div className="h-full bg-slate-300" style={{ width: `${(t.noDeadline / sum) * 100}%` }} />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    {t.onTime > 0 && <span className="text-emerald-700">{t.onTime} навреме</span>}
                    {t.late > 0 && <span className="font-medium text-red-700">{t.late} закъснели</span>}
                    {t.noDeadline > 0 && !noDeadlines && <span className="text-slate-600">{t.noDeadline} без срок</span>}
                    {t.assignedOpen > 0 && (
                      <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">Чака го сега: {t.assignedOpen}</span>
                    )}
                    {t.assignedLate > 0 && (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">Поети от него, закъснели: {t.assignedLate}</span>
                    )}
                  </div>
                  {kinds && <Meta>{kinds}</Meta>}
                </div>
              )
            })}
          </CardContent></Card>
        </>
      )}
    </Fold>
  )
}

const LEVEL = {
  high: { text: 'Поема много', cls: 'bg-amber-100 text-amber-900' },
  normal: { text: 'Нормално', cls: 'bg-slate-100 text-slate-700' },
  low: { text: 'Поема малко', cls: 'bg-sky-50 text-sky-800' },
}

/**
 * „Натоварване“ (Владимир, 2026-12-05): what each did in the period and what is
 * on their name now, against the colleagues of the same group (lib/ceo/workload).
 */
function WorkloadTab({ loads, name, sub }: { loads: PersonLoad[]; name: (id: string) => string; sub: (id: string) => string }) {
  const groups = (['office', 'stores', 'admins'] as WorkGroup[])
    .map(g => ({ g, rows: loads.filter(l => l.group === g) }))
    .filter(x => x.rows.length > 0)
  return (
    <>
      <Meta>
        Какво е свършил всеки за периода и колко задачи е поел сега, спрямо колегите от същата група. „Претоварен сега“: 5 или повече поети задачи, или 3 и някоя след срока.
        Делът е средното от частта му във всеки вид работа на групата (продажби, етикети, пратки…).
      </Meta>
      <Note>
        Сами се броят: продажби, приети доставки, етикети, опаковани, изпратени и приети пратки, решени проблеми.
        Всичко друго (работа по друг повод) се вижда тук само ако е дадено като задача с „Нова задача“ в брифа, с оценка колко часа ще отнеме.
      </Note>
      {groups.length === 0 ? <Card><CardContent className="p-0"><Empty>Няма свършена работа за периода.</Empty></CardContent></Card> : groups.map(({ g, rows }) => (
        <Card key={g}><CardContent className="p-0">
          <div className="flex items-baseline justify-between gap-2 border-b px-3 py-2 sm:px-4">
            <span className="font-semibold text-slate-900">{GROUP_LABEL[g]}</span>
            <Meta as="span">{rows.length} {rows.length === 1 ? 'човек' : 'души'} · равен дял {pct(Math.round((rows[0].fair) * 1000) / 10)}</Meta>
          </div>
          <div className="divide-y">
            {rows.map(l => {
              const share = l.share == null ? null : Math.round(l.share * 1000) / 10
              const lv = LEVEL[l.level]
              return (
                <div key={l.id} className="space-y-2 px-3 py-3 sm:px-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-slate-900">{name(l.id)}</div>
                      {sub(l.id) && <Meta>{sub(l.id)}</Meta>}
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      {l.overloadedNow && <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Претоварен сега</span>}
                      {rows.length > 1 && <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', lv.cls)}>{lv.text}</span>}
                    </div>
                  </div>
                  {share != null && rows.length > 1 && (
                    <div className="space-y-1">
                      <div className="relative h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                        <div className={cn('h-full rounded-full', l.level === 'high' ? 'bg-amber-500' : l.level === 'low' ? 'bg-sky-400' : 'bg-primary')}
                          style={{ width: `${Math.min(100, Math.max(2, share))}%` }} />
                        <div className="absolute inset-y-0 w-0.5 bg-slate-500" style={{ left: `${Math.min(100, l.fair * 100)}%` }} title="равен дял" />
                      </div>
                      <Meta>Дял от работата на групата: {pct(share)}</Meta>
                    </div>
                  )}
                  <p className="text-sm text-slate-700">{doneText(l.done) || 'Нищо свършено за периода.'}{l.saleDays > 0 && <span className="text-slate-500"> · {l.saleDays} {l.saleDays === 1 ? 'ден' : 'дни'} с продажби</span>}</p>
                  {l.openNow > 0 && (
                    <p className={cn('inline-flex rounded-full px-2 py-0.5 text-xs font-medium', l.lateNow ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900')}>
                      Поети задачи сега: {l.openNow}{l.lateNow ? `, ${l.lateNow} след срока` : ''}
                    </p>
                  )}
                  {(l.manualHours > 0 || l.openHours > 0) && (
                    <Meta>
                      Възложени задачи по оценка: {[l.manualHours > 0 ? `свършени около ${hoursText(l.manualHours)}` : '',
                        l.openHours > 0 ? `предстоят около ${hoursText(l.openHours)}` : ''].filter(Boolean).join(', ')}
                    </Meta>
                  )}
                </div>
              )
            })}
          </div>
        </CardContent></Card>
      ))}
    </>
  )
}

/** What is late now, per kind, and the deadlines. Late tasks are reminded every morning (lib/ceo/reminders.ts). */
function TasksSection({ data, personName, storeName, onDeadlines }: {
  data: Data
  personName: (id: string | null) => string
  storeName: (id: string | null) => string
  onDeadlines: (d: Deadlines) => void
}) {
  const [showAll, setShowAll] = useState(false)
  const [editing, setEditing] = useState(false)
  if (data.tasksError) {
    return (
      <Fold id="ceo-deadlines" title="Срокове и закъснения">
        <Note tone="warn">{data.tasksError}</Note>
      </Fold>
    )
  }
  const t = data.tasks!
  const noDeadlines = Object.keys(data.deadlines).length === 0
  const late = showAll ? t.late : t.late.slice(0, 8)
  // Taken with „Поемам“ (or a trip's driver): that person. Otherwise the team, and nobody took it.
  const who = (x: LateTask) => x.owner_id ? `на името на ${personName(x.owner_id)}`
    : x.kind === 'send' ? 'чака: Офис, няма шофьор' : `никой не я е поел (${TASK_TEAM[x.kind]})`

  return (
    <Fold id="ceo-deadlines" title="Срокове и закъснения"
      count={noDeadlines ? undefined : t.late.length ? `${t.late.length} след срока сега` : 'нищо след срока'}
      hint="Колко може да чака всяка стъпка и какво е след срока.">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Meta className="min-w-0 flex-1">Закъснелите се напомнят сами всяка сутрин в 7:00 на поелия, а ако никой не ги е поел — на екипа.</Meta>
        <Button variant="outline" size="sm" onClick={() => setEditing(e => !e)}>{editing ? 'Затвори' : 'Сроковете'}</Button>
      </div>

      {editing && <DeadlinesForm deadlines={data.deadlines} onSaved={d => { onDeadlines(d); setEditing(false) }} />}
      {noDeadlines && !editing && <Note>Още няма срокове. Натиснете „Сроковете“ и задайте в часове колко може да чака всяка стъпка.</Note>}

      {!noDeadlines && (
        <Card><CardContent className="space-y-2 p-3 sm:p-4">
          <div className="text-sm font-medium text-slate-900">Какво е след срока сега</div>
          {t.late.length === 0 ? <Note tone="success">Нищо не е след срока.</Note> : (
            <ul className="divide-y">
              {late.map(x => {
                const href = taskHref(x)
                const title = taskTitle(x)
                return (
                  <li key={`${x.kind}-${x.ref_id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                    <div className="min-w-0">
                      {href ? <Link href={href} className="font-medium text-slate-900 hover:underline">{title}</Link> : <span className="font-medium">{title}</span>}
                      <Meta>{[storeName(x.store_id), who(x)].filter(Boolean).join(' · ')}</Meta>
                    </div>
                    <div className="ml-auto text-right text-sm tabular-nums">
                      <span className="font-semibold text-red-700">+{formatHours(x.over)}</span>
                      <Meta as="span" className="block">чака {formatHours(x.waited)}, срок {formatHours(x.deadline)}</Meta>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          {t.late.length > 8 && (
            <Button variant="ghost" size="sm" onClick={() => setShowAll(s => !s)}>{showAll ? 'Покажи по-малко' : `Покажи още ${t.late.length - 8}`}</Button>
          )}
        </CardContent></Card>
      )}

      <Card><CardContent className="divide-y p-0">
        {TASK_KINDS.map(k => {
          const s = t.byKind[k]
          const limit = data.deadlines[k]
          return (
            <div key={k} className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 py-3 sm:px-4">
              <div className="min-w-[10rem] flex-1">
                <div className="font-medium text-slate-900">{TASK_LABEL[k]}</div>
                <Meta>{limit ? `срок ${formatHours(limit)}` : 'без срок'} · {TASK_FROM[k]}</Meta>
              </div>
              <Figure label="Чакат сега">{s.open}{s.late > 0 && <span className="ml-1.5 text-xs font-normal text-red-700">{s.late} след срока</span>}</Figure>
              <Figure label="Свършени за периода">{s.done}{s.doneLate > 0 && <span className="ml-1.5 text-xs font-normal text-red-700">{s.doneLate} закъснели</span>}</Figure>
              <Figure label="Обикновено отнема">{s.median == null ? '—' : formatHours(s.median)}</Figure>
            </div>
          )
        })}
      </CardContent></Card>
    </Fold>
  )
}

function DeadlinesForm({ deadlines, onSaved }: { deadlines: Deadlines; onSaved: (d: Deadlines) => void }) {
  const [values, setValues] = useState<Record<TaskKind, string>>(() =>
    Object.fromEntries(TASK_KINDS.map(k => [k, deadlines[k] != null ? String(deadlines[k]) : ''])) as Record<TaskKind, string>)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const r = await fetch('/api/ceo/deadlines', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deadlines: Object.fromEntries(TASK_KINDS.map(k => [k, values[k].trim() || null])) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      onSaved(d.deadlines || {})
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не се записа')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card><CardContent className="space-y-3 p-3 sm:p-4">
      <div className="text-sm font-medium text-slate-900">Колко часа може да чака всяка стъпка</div>
      <Meta>Празно поле = без срок. 24 = един ден, 48 = два дни. Часовете текат и през нощта и почивните дни.</Meta>
      <div className="grid gap-3 sm:grid-cols-2">
        {TASK_KINDS.map(k => (
          <label key={k} className="flex items-center justify-between gap-3 rounded-lg border p-2">
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">{TASK_LABEL[k]}</span>
              <Meta as="span" className="block">{TASK_FROM[k]}</Meta>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <input inputMode="decimal" value={values[k]} onChange={e => setValues(v => ({ ...v, [k]: e.target.value }))}
                aria-label={`${TASK_LABEL[k]}, часове`} placeholder="—"
                className="h-10 w-20 rounded-md border px-2 text-right tabular-nums" />
              <span className="text-sm text-slate-600">ч.</span>
            </span>
          </label>
        ))}
      </div>
      {error && <Note tone="danger">{error}</Note>}
      <Button onClick={save} disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запиши сроковете</Button>
    </CardContent></Card>
  )
}

const MONTHS = ['януари', 'февруари', 'март', 'април', 'май', 'юни', 'юли', 'август', 'септември', 'октомври', 'ноември', 'декември']
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const shiftMonth = (m: string, n: number) => {
  const d = new Date(`${m}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}

function PlanBar({ done }: { done: number | null }) {
  if (done == null) return null
  const tone = done >= 100 ? 'bg-emerald-500' : done >= 85 ? 'bg-amber-500' : 'bg-red-500'
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100" role="img" aria-label={`${pct(done)} от плана`}>
      <div className={cn('h-2 rounded-full', tone)} style={{ width: `${Math.min(100, done)}%` }} />
    </div>
  )
}

function PlanRow({ name, color, p, bold }: { name: string; color?: string; p: StorePlan; bold?: boolean }) {
  return (
    <div className="space-y-1.5 px-3 py-3 sm:px-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className={cn('flex min-w-0 items-center gap-2 text-slate-900', bold ? 'font-semibold' : 'font-medium')}>
          {color && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: color }} aria-hidden />}
          <span className="truncate">{name}</span>
        </span>
        <span className="text-sm tabular-nums">
          {p.plan == null ? <Meta as="span">без план за целия период · {eur(p.actual)}</Meta> : <>
            <b>{eur(p.actual)}</b> <span className="text-slate-500">от {eur(p.plan)}</span>
            <span className={cn('ml-2 font-semibold', (p.done ?? 0) >= 100 ? 'text-emerald-700' : (p.done ?? 0) >= 85 ? 'text-amber-700' : 'text-red-700')}>{pct(p.done ?? 0)}</span>
          </>}
        </span>
      </div>
      <PlanBar done={p.done} />
      {p.forecast != null && p.monthPlan != null && (
        <Meta>При това темпо месецът ще стигне {eur(p.forecast)}, {pct(p.forecastPct ?? 0)} от плана за месеца ({eur(p.monthPlan)}).</Meta>
      )}
    </div>
  )
}

/** The plan per store against what was sold, and where the month is heading. */
function PlanSection({ data, today, dot, onSaved }: { data: Data; today: string; dot: (id: string) => string; onSaved: () => void }) {
  const [editing, setEditing] = useState(false)
  const plan = data.plan
  const none = !plan || (plan.total.plan == null && plan.total.monthPlan == null)
  const ids = plan ? data.stores.filter(s => plan.stores[s.id] && (plan.stores[s.id].plan != null || plan.stores[s.id].monthPlan != null)) : []
  return (
    <Fold id="ceo-plan" title="План и изпълнение" hint="Колко оборот очаквате от всеки обект и докъде е стигнал.">
      {!data.planError && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" onClick={() => setEditing(e => !e)}>{editing ? 'Затвори' : 'Планът'}</Button>
        </div>
      )}
      {data.planError && <Note tone="warn">{data.planError}</Note>}
      {editing && <TargetsForm stores={data.stores} today={today} onSaved={() => { setEditing(false); onSaved() }} />}
      {!data.planError && none && !editing && <Note>Още няма план. Натиснете „Планът“ и задайте колко оборот очаквате от всеки обект за месеца.</Note>}
      {plan && !none && (
        <Card><CardContent className="divide-y p-0">
          <PlanRow name="Всички обекти с план" p={plan.total} bold />
          {ids.map(s => <PlanRow key={s.id} name={s.name} color={dot(s.id)} p={plan.stores[s.id]} />)}
        </CardContent></Card>
      )}
    </Fold>
  )
}

function TargetsForm({ stores, today, onSaved }: { stores: Store[]; today: string; onSaved: () => void }) {
  const [month, setMonth] = useState(monthOf(today))
  const [values, setValues] = useState<Record<string, string>>({})
  const [lastMonth, setLastMonth] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    fetch(`/api/ceo/targets?month=${month}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Грешка'); return d })
      .then(d => {
        if (!live) return
        setValues(Object.fromEntries(stores.map(s => [s.id, d.targets[s.id] != null ? String(d.targets[s.id]) : ''])))
        setLastMonth(d.lastMonth || {})
      })
      .catch(e => live && setError(e instanceof Error ? e.message : 'Грешка'))
      .finally(() => live && setLoading(false))
    return () => { live = false }
  }, [month, stores])

  const copyLast = () => setValues(v => Object.fromEntries(stores.map(s => [s.id, lastMonth[s.id] ? String(Math.round(lastMonth[s.id] / 100) * 100) : v[s.id] || ''])))

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const r = await fetch('/api/ceo/targets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, targets: Object.fromEntries(stores.map(s => [s.id, (values[s.id] || '').trim() || null])) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не се записа')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card><CardContent className="space-y-3 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-medium text-slate-900">План за оборота по обекти</div>
        <div className="inline-flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setMonth(m => shiftMonth(m, -1))} aria-label="Предишен месец">‹</Button>
          <span className="min-w-[9rem] text-center text-sm font-medium capitalize">{monthName(month)}</span>
          <Button variant="outline" size="sm" onClick={() => setMonth(m => shiftMonth(m, 1))} aria-label="Следващ месец">›</Button>
        </div>
      </div>
      <Meta>В евро за целия месец. Празно поле = без план. За период, който хваща част от месеца, планът се смята по дни.</Meta>
      {loading ? <div className="flex h-16 items-center text-sm text-muted-foreground"><Loader2 className="mr-2 h-4 w-4 animate-spin" />Зареждане…</div> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {stores.map(s => (
            <label key={s.id} className="flex items-center justify-between gap-3 rounded-lg border p-2">
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-900">{s.name}</span>
                <Meta as="span" className="block">{lastMonth[s.id] ? `${monthName(monthOf(addDays(month, -1)))}: ${eur(lastMonth[s.id])}` : 'миналия месец: няма продажби'}</Meta>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <input inputMode="decimal" value={values[s.id] ?? ''} onChange={e => setValues(v => ({ ...v, [s.id]: e.target.value }))}
                  aria-label={`${s.name}, план в евро`} placeholder="—" className="h-10 w-28 rounded-md border px-2 text-right tabular-nums" />
                <span className="text-sm text-slate-600">€</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {error && <Note tone="danger">{error}</Note>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={saving || loading}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запиши плана</Button>
        <Button variant="outline" onClick={copyLast} disabled={loading}>Като миналия месец</Button>
      </div>
    </CardContent></Card>
  )
}
