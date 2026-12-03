'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Loader2, Minus, TrendingDown, TrendingUp } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Empty, Meta, Note, SectionTitle } from '@/components/ui/text'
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

type Store = { id: string; name: string; slot: number; warehouse: boolean }
type Person = { id: string; name: string; roles: string[]; store_id: string | null; active: boolean }
type Data = {
  range: Range
  prev: Range
  stores: Store[]
  people: Person[]
  byStore: { total: Sum; rows: Record<string, Sum> }
  bySeller: { total: Sum; rows: Record<string, Sum> }
  deadlines: Deadlines
  tasks: TaskReport | null
  tasksError: string | null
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
        <div className={cn('space-y-8', loading && 'opacity-60')}>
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

          {/* Stores */}
          <section className="space-y-3">
            <SectionTitle>Обекти</SectionTitle>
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
          </section>

          <PeopleSection data={data} prevLabel={prevLabel} storeName={storeName} />

          <TasksSection data={data} personName={personName} storeName={storeName} onDeadlines={reloadDeadlines} />

          <CeoInsightsSection range={data.range} />
        </div>
      )}
    </div>
  )
}

/** Each employee: turnover for the period and the tasks they did or were given. */
function PeopleSection({ data, prevLabel, storeName }: { data: Data; prevLabel: string; storeName: (id: string | null) => string }) {
  const sales = data.bySeller.rows
  const tasks = data.tasks?.people || {}
  const ids = new Set([...Object.keys(sales), ...Object.keys(tasks)])
  const list = data.people
    .filter(p => ids.has(p.id))
    .sort((a, b) => (sales[b.id]?.revenue || 0) - (sales[a.id]?.revenue || 0)
      || (tasks[b.id]?.done || 0) - (tasks[a.id]?.done || 0)
      || a.name.localeCompare(b.name, 'bg'))

  return (
    <section className="space-y-3">
      <SectionTitle count={list.length ? `${list.length} души` : undefined}>Служители</SectionTitle>
      <Meta>Оборотът е от продажбите, които човекът е записал. „Свършени“ са стъпките от доставките, които е отметнал в периода; „в срок“ е спрямо сроковете по-долу. „Възложени лично“ са курсовете, в които е определен за шофьор или да предаде на куриера.</Meta>
      <Card><CardContent className="divide-y p-0">
        {list.length === 0 ? <Empty>Няма продажби и задачи за периода.</Empty> : list.map(p => {
          const s = sales[p.id]
          const t = tasks[p.id]
          const share = s && data.bySeller.total.revenue > 0 ? (s.revenue / data.bySeller.total.revenue) * 100 : null
          return (
            <div key={p.id} className="grid gap-3 px-3 py-3 sm:px-4 lg:grid-cols-[minmax(10rem,1fr)_2fr_2fr]">
              <div className="min-w-0">
                <div className="truncate font-medium text-slate-900">{p.name}{!p.active && <span className="ml-1 text-xs font-normal text-slate-500">(неактивен)</span>}</div>
                {p.store_id && <Meta>{storeName(p.store_id)}</Meta>}
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {s ? <>
                  <Figure label="Оборот">{eur(s.revenue)} <PctBadge value={s.changePct} title={`${prevLabel}: ${eur(s.prevRevenue)}`} /></Figure>
                  <Figure label="Дял">{share == null ? '—' : pct(Math.round(share * 10) / 10)}</Figure>
                  <Figure label="Бройки">{s.units.toLocaleString('bg-BG')}</Figure>
                  <Figure label="Дни с продажби">{s.days}</Figure>
                  <Figure label="Печалба">{s.profit == null ? '—' : eur(s.profit)}</Figure>
                </> : <Meta className="self-center">Без продажби</Meta>}
              </div>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {t ? <>
                  <Figure label="Свършени">
                    {t.done}
                    {t.done > 0 && (t.onTime + t.late) > 0 && (
                      <span className={cn('ml-1.5 text-xs font-normal', t.late ? 'text-red-700' : 'text-emerald-700')}>
                        {t.onTime} в срок{t.late ? `, ${t.late} закъснели` : ''}
                      </span>
                    )}
                  </Figure>
                  {t.assigned > 0 && (
                    <Figure label="Възложени лично">
                      {t.assigned}
                      {t.assignedOpen > 0 && <span className={cn('ml-1.5 text-xs font-normal', t.assignedLate ? 'text-red-700' : 'text-slate-600')}>
                        {t.assignedOpen} чакат{t.assignedLate ? `, ${t.assignedLate} след срока` : ''}
                      </span>}
                    </Figure>
                  )}
                  {Object.keys(t.byKind).length > 0 && (
                    <Figure label="Какво">
                      <span className="text-xs font-normal text-slate-700">
                        {TASK_KINDS.filter(k => t.byKind[k]).map(k => `${TASK_LABEL[k].toLowerCase()} ${t.byKind[k]}`).join(', ')}
                      </span>
                    </Figure>
                  )}
                </> : <Meta className="self-center">Без задачи</Meta>}
              </div>
            </div>
          )
        })}
      </CardContent></Card>
    </section>
  )
}

/** What is late now (quietly: nobody else is told), per kind, and the deadlines. */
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
      <section className="space-y-3">
        <SectionTitle>Срокове и закъснения</SectionTitle>
        <Note tone="warn">{data.tasksError}</Note>
      </section>
    )
  }
  const t = data.tasks!
  const noDeadlines = Object.keys(data.deadlines).length === 0
  const late = showAll ? t.late : t.late.slice(0, 8)
  const who = (x: LateTask) => x.owner_id ? personName(x.owner_id)
    : x.kind === 'store' ? (storeName(x.store_id) || TASK_TEAM.store) : TASK_TEAM[x.kind]

  return (
    <section className="space-y-3">
      <SectionTitle count={noDeadlines ? undefined : t.late.length ? `${t.late.length} след срока сега` : 'нищо след срока'}
        action={<Button variant="outline" size="sm" onClick={() => setEditing(e => !e)}>{editing ? 'Затвори' : 'Сроковете'}</Button>}>
        Срокове и закъснения
      </SectionTitle>
      <Meta>Вижда го само CEO. Никой не получава известие.</Meta>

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
                      <Meta>{[storeName(x.store_id), `чака: ${who(x)}`].filter(Boolean).join(' · ')}</Meta>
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
    </section>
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
