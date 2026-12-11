import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { requireCeo } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { sofiaToday } from '@/lib/date-utils'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { PRESETS, presetRange, previousRange, rangeError, rangeLabel, type Range } from '@/lib/ceo/period'
import { loadEfficiencyInputs } from '@/lib/ceo/efficiency-db'
import { EFF_KINDS, buildEfficiency, effTone, formatDuration, nowMs, speedWord, type EffKind } from '@/lib/ceo/efficiency'
import { drillKind, drillPerson, type DrillTask } from '@/lib/ceo/efficiency-drill'
import { EFF_LABEL, taskHref, taskTitle } from '@/lib/ceo/task-links'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { OnTimeRule, TONE_TEXT, TimeChange, drillHref, limitText } from '@/components/ceo/efficiency-sections'

export const dynamic = 'force-dynamic'

type Search = Promise<Record<string, string | string[] | undefined>>
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || ''

function Tile({ label, value, sub, className }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string }) {
  return (
    <div className="rounded-xl border bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={cn('mt-1 text-xl font-semibold tabular-nums text-slate-900 sm:text-2xl', className)}>{value}</div>
      {sub && <div className="mt-1">{sub}</div>}
    </div>
  )
}

/** A thin bar for the weeks and the spread: plain boxes, nothing to load. */
function Bars({ rows }: { rows: { label: string; value: number | null; text: string; extra?: string }[] }) {
  const max = Math.max(...rows.map(r => r.value ?? 0), 0) || 1
  return (
    <ul className="space-y-1.5">
      {rows.map(r => (
        <li key={r.label} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 text-sm">
          <span className="text-slate-600 tabular-nums">{r.label}</span>
          <span className="h-2.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
            {r.value != null && r.value > 0 && <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} />}
          </span>
          <span className="whitespace-nowrap text-right tabular-nums text-slate-900">{r.text}{r.extra && <span className="ml-1 text-xs text-slate-500">{r.extra}</span>}</span>
        </li>
      ))}
    </ul>
  )
}

function TaskList({ tasks, name, storeName, showWho, empty, limit = 15 }: {
  tasks: DrillTask[]; name: (id: string | null) => string; storeName: (id: string | null) => string; showWho: boolean; empty: string; limit?: number
}) {
  if (!tasks.length) return <Card><CardContent className="p-0"><Empty>{empty}</Empty></CardContent></Card>
  const shown = tasks.slice(0, limit)
  return (
    <Card><CardContent className="p-0">
      <ul className="divide-y">
        {shown.map(t => {
          const href = taskHref(t)
          const title = taskTitle(t)
          return (
            <li key={`${t.kind}-${t.ref_id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 sm:px-4">
              <div className="min-w-0">
                {href ? <Link href={href} className="font-medium text-slate-900 hover:underline">{title}</Link> : <span className="font-medium text-slate-900">{title}</span>}
                <Meta>{[showWho ? (t.who ? name(t.who) : 'никой не я е поел') : EFF_LABEL[t.kind], storeName(t.store_id),
                  t.done_at ? `свършена ${new Date(t.done_at).toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia', day: 'numeric', month: 'numeric' })}` : ''].filter(Boolean).join(' · ')}</Meta>
              </div>
              <div className="ml-auto text-right text-sm tabular-nums">
                <span className={cn('font-semibold', t.late ? 'text-red-700' : 'text-slate-900')}>{formatDuration(t.took)}</span>
                <Meta as="span" className="block">{t.done_at ? '' : 'чака · '}{limitText(t.limit)}</Meta>
              </div>
            </li>
          )
        })}
      </ul>
      {tasks.length > limit && <Meta className="border-t px-3 py-2 sm:px-4">и още {tasks.length - limit}</Meta>}
    </CardContent></Card>
  )
}

const dm = (iso: string) => `${Number(iso.slice(8, 10))}.${iso.slice(5, 7)}`

/**
 * The details of „Ефективност“ (Владимир, 2026-12-11), read only when opened:
 * ?kind=label|pack|send|store|problem|manual or ?person=<id>, and from/to.
 */
export default async function EfficiencyPage({ searchParams }: { searchParams: Search }) {
  await requireCeo()
  const sp = await searchParams
  const today = sofiaToday()
  let range: Range = { from: one(sp.from), to: one(sp.to) }
  if (rangeError(range, today)) range = presetRange('month', today)
  const kindParam = one(sp.kind)
  const kind = (EFF_KINDS as string[]).includes(kindParam) ? kindParam as EffKind : null
  const personId = kind ? '' : one(sp.person)

  const admin = createAdminClient() as any
  const back = (
    <Button asChild variant="ghost" size="icon"><Link href="/ceo?v=team" aria-label="Назад към „Развитие“"><ArrowLeft className="h-4 w-4" /></Link></Button>
  )

  let inputs: Awaited<ReturnType<typeof loadEfficiencyInputs>>
  try {
    inputs = await loadEfficiencyInputs(admin, range)
  } catch (e) {
    return (
      <div className="space-y-4">
        <PageHeader title="Ефективност" back={back} />
        <Note tone="warn">{isMissingDbObject(e) ? 'Сроковете още не са в базата: пуснете миграцията 20261207_ceo_task_deadlines.sql' : 'Данните не се заредиха. Опреснете страницата.'}</Note>
      </div>
    )
  }
  const [{ data: users }, { data: stores }] = await Promise.all([
    admin.from('users').select('id, display_name, email, store_id, is_active'),
    admin.from('stores').select('id, name'),
  ])
  const people = new Map<string, any>((users || []).map((u: any) => [u.id, u]))
  const name = (id: string | null) => (id && (people.get(id)?.display_name || people.get(id)?.email)) || '—'
  const storeNames = new Map<string, string>((stores || []).map((s: any) => [s.id, s.name]))
  const storeName = (id: string | null) => (id && storeNames.get(id)) || ''

  const now = nowMs()
  const prev = previousRange(range)
  const eff = buildEfficiency({ rows: inputs.rows, labelEvents: inputs.labelEvents, deadlines: inputs.deadlines, range, prev, today, now })
  const common = { rows: inputs.rows, labelEvents: inputs.labelEvents, deadlines: inputs.deadlines, usual: eff.usual, range, now }

  const periods = (q: Record<string, string>) => (
    <nav className="flex flex-wrap gap-1.5" aria-label="Период">
      {PRESETS.filter(p => ['week', 'month', 'last_month', 'd90'].includes(p.key)).map(p => {
        const r = presetRange(p.key, today)
        const on = r.from === range.from && r.to === range.to
        return (
          <Link key={p.key} href={drillHref(q, r)} aria-current={on ? 'page' : undefined}
            className={cn('rounded-full border px-3 py-1 text-sm', on ? 'border-primary bg-primary text-primary-foreground' : 'bg-white text-slate-700 hover:bg-slate-50')}>
            {p.label}
          </Link>
        )
      })}
    </nav>
  )

  if (kind) {
    const s = eff.stages[kind]
    const d = drillKind({ ...common, kind })
    const l = eff.label
    return (
      <div className="space-y-6">
        <PageHeader title={EFF_LABEL[kind]} back={back} intro={`${rangeLabel(range)} · ${limitText(s.limit)}`} />
        {periods({ kind })}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Обикновено отнема" value={formatDuration(s.median)}
            sub={<TimeChange pct={s.changePct} title={s.prevMedian != null ? `преди: ${formatDuration(s.prevMedian)}` : undefined} />} />
          <Tile label="Свършени" value={s.done} />
          <Tile label="Бавни (след срока)" value={s.late} className={s.late ? 'text-red-700' : undefined} />
          <Tile label="Чакат сега" value={s.open} sub={s.openLate ? <span className="text-sm text-red-700">{s.openLate} след срока</span> : undefined} />
        </div>
        {kind === 'label' && (
          <Note>
            Етикетирането е от получаването в Офис до последния етикет. От него чакането до първия етикет е {formatDuration(l.wait)},
            а самото лепене е {formatDuration(l.work)}.{l.per10 != null && ` Около ${l.per10.toLocaleString('bg-BG')} мин. на 10 етикета (по времето между отметките, без почивките над 45 мин.).`}
          </Note>
        )}
        <OnTimeRule />

        <section className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-2">
            <SectionTitle count="последните 12 седмици">Обикновено време по седмици</SectionTitle>
            <Card><CardContent className="p-3 sm:p-4">
              {d.weeks.every(w => w.n === 0) ? <Empty>Няма свършени задачи.</Empty> : (
                <Bars rows={d.weeks.map(w => ({ label: dm(w.week), value: w.median, text: w.n ? formatDuration(w.median) : '—', extra: w.n ? `(${w.n})` : undefined }))} />
              )}
              <Meta className="mt-2">Седмицата е от понеделник. В скобите е колко задачи са свършени.</Meta>
            </CardContent></Card>
          </div>
          <div className="space-y-2">
            <SectionTitle count={rangeLabel(range)}>Колко време отнемат</SectionTitle>
            <Card><CardContent className="p-3 sm:p-4">
              {s.done === 0 ? <Empty>Няма свършени задачи за периода.</Empty> : (
                <Bars rows={d.spread.map(b => ({ label: b.label, value: b.n, text: `${b.n}` }))} />
              )}
            </CardContent></Card>
          </div>
        </section>

        <section className="space-y-2">
          <SectionTitle>По хора</SectionTitle>
          <Card><CardContent className="divide-y p-0">
            {d.people.length === 0 ? <Empty>Никой не е свършил такава задача за периода.</Empty> : d.people.map(p => (
              <Link key={p.id} href={drillHref({ person: p.id }, range)} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-2.5 hover:bg-slate-50 sm:px-4">
                <span className="min-w-[9rem] flex-1 font-medium text-slate-900">{name(p.id)}</span>
                <span className="text-sm tabular-nums text-slate-700">{p.done} свършени</span>
                {p.late > 0 && <span className="text-sm text-red-700">{p.late} бавни</span>}
                <span className="text-sm tabular-nums text-slate-700">обикновено {formatDuration(p.median)}</span>
                {p.per10 != null && <span className="text-sm tabular-nums text-slate-700">{p.per10.toLocaleString('bg-BG')} мин. / 10 етикета</span>}
              </Link>
            ))}
          </CardContent></Card>
        </section>

        <section className="space-y-2">
          <SectionTitle count={d.open.length ? `${d.open.length}` : undefined}>Чакат сега, най-дълго чакащите първо</SectionTitle>
          <TaskList tasks={d.open} name={name} storeName={storeName} showWho empty="Нищо не чака." />
        </section>
        <section className="space-y-2">
          <SectionTitle count={rangeLabel(range)}>Най-бавните свършени</SectionTitle>
          <TaskList tasks={d.done} name={name} storeName={storeName} showWho empty="Няма свършени задачи за периода." />
        </section>
      </div>
    )
  }

  const u = people.get(personId)
  if (!u) {
    return (
      <div className="space-y-4">
        <PageHeader title="Ефективност" back={back} />
        <Note>Изберете човек или стъпка от „Развитие“.</Note>
      </div>
    )
  }
  const p = eff.people[personId]
  const d = drillPerson({ ...common, person: personId })
  const tone = effTone(p?.efficiency ?? null)
  const speed = speedWord(p?.speed ?? null)
  return (
    <div className="space-y-6">
      <PageHeader title={name(personId)} back={back}
        intro={[rangeLabel(range), storeName(u.store_id), u.is_active === false ? 'неактивен' : ''].filter(Boolean).join(' · ')} />
      {periods({ person: personId })}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Ефективност" value={p?.efficiency == null ? '—' : `${p.efficiency} %`} className={tone ? TONE_TEXT[tone] : undefined}
          sub={speed ? <span className={cn('text-sm', speed.tone === 'good' ? 'text-emerald-700' : speed.tone === 'bad' ? 'text-red-700' : 'text-slate-600')}>{speed.text}</span> : undefined} />
        <Tile label="Свършени" value={p?.done ?? 0} sub={p && p.noLimit > 0 ? <Meta>{p.noLimit} без срок</Meta> : undefined} />
        <Tile label="Навреме / закъснели" value={<><span className="text-emerald-700">{p?.onTime ?? 0}</span> <span className="text-slate-400">/</span> <span className={p?.late ? 'text-red-700' : undefined}>{p?.late ?? 0}</span></>} />
        <Tile label="На негово име сега" value={d.open.length} sub={p?.openLate ? <span className="text-sm text-red-700">{p.openLate} след срока</span> : undefined} />
      </div>
      <OnTimeRule />

      <section className="space-y-2">
        <SectionTitle>По вид работа, спрямо екипа</SectionTitle>
        <Card><CardContent className="divide-y p-0">
          {d.kinds.length === 0 ? <Empty>Няма свършени задачи за периода.</Empty> : d.kinds.map(k => {
            const ratio = k.usual && k.usual >= 0.05 && k.median != null ? k.median / k.usual : null
            return (
              <Link key={k.kind} href={drillHref({ kind: k.kind }, range)} className="flex flex-wrap items-center gap-x-6 gap-y-1 px-3 py-2.5 hover:bg-slate-50 sm:px-4">
                <span className="min-w-[10rem] flex-1 font-medium text-slate-900">{EFF_LABEL[k.kind]}</span>
                <span className="text-sm tabular-nums text-slate-700">{k.done} свършени</span>
                <span className="text-sm text-emerald-700">{k.onTime} навреме</span>
                {k.late > 0 && <span className="text-sm text-red-700">{k.late} закъснели</span>}
                <span className="text-sm tabular-nums text-slate-700">
                  обикновено {formatDuration(k.median)}
                  {k.usual != null && <span className="text-slate-500"> (екипът: {formatDuration(k.usual)})</span>}
                  {ratio != null && ratio >= 1.25 && <span className="ml-1 text-red-700">по-бавно</span>}
                  {ratio != null && ratio <= 0.8 && <span className="ml-1 text-emerald-700">по-бързо</span>}
                </span>
              </Link>
            )
          })}
        </CardContent></Card>
        {d.labels > 0 && (
          <Meta>Етикети за периода: {d.labels.toLocaleString('bg-BG')}{d.per10 != null && `, около ${d.per10.toLocaleString('bg-BG')} мин. на 10 етикета`}.</Meta>
        )}
      </section>

      <section className="space-y-2">
        <SectionTitle count={d.open.length ? `${d.open.length}` : undefined}>На негово име сега</SectionTitle>
        <TaskList tasks={d.open} name={name} storeName={storeName} showWho={false} empty="Няма поети задачи." />
      </section>
      <section className="space-y-2">
        <SectionTitle count={rangeLabel(range)}>Свършени, закъснелите първо</SectionTitle>
        <TaskList tasks={d.done} name={name} storeName={storeName} showWho={false} empty="Няма свършени задачи за периода." limit={30} />
      </section>
    </div>
  )
}
