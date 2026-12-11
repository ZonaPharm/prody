'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, Meta, Note } from '@/components/ui/text'
import { Fold } from '@/components/ui/fold'
import { cn } from '@/lib/utils'
import { EFF_KINDS, effTone, formatDuration, speedWord, type EffKind, type Efficiency, type Limit, type StageEff } from '@/lib/ceo/efficiency'
import { EFF_LABEL } from '@/lib/ceo/task-links'
import type { Range } from '@/lib/ceo/period'

export const EFF_SHORT: Record<EffKind, string> = {
  label: 'етикети', pack: 'опаковане', send: 'изпращане', store: 'приемане', problem: 'проблеми', manual: 'възложени',
}

export const TONE_TEXT = { good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-red-700' } as const

export const drillHref = (q: Record<string, string>, range: Range) =>
  `/ceo/efficiency?${new URLSearchParams({ ...q, from: range.from, to: range.to })}`

/** What „навреме“ means, in one line. */
export function OnTimeRule() {
  return (
    <Meta>
      „Навреме“ е в срока от „Срокове и закъснения“. Където срок няма, значи не по-бавно от 3 от 4 такива задачи за последните 90 дни.
      Задачите от „Нова задача“ са навреме до датата им.
    </Meta>
  )
}

export function limitText(l: Limit): string {
  if (!l) return 'без срок'
  if ('at' in l) return 'до датата си'
  return l.source === 'ceo' ? `срок ${formatDuration(l.hours)}` : `обичайно до ${formatDuration(l.hours)}`
}

/**
 * „Служители“ → „Задачи“ (Владимир, 2026-12-11): one line per person: how
 * much of their work was done in time (Ефективност), how much they did and
 * how fast. Tap = the details.
 */
export function EfficiencyTab({ eff, range, name, sub }: {
  eff: Efficiency
  range: Range
  name: (id: string) => string
  sub: (id: string) => string
}) {
  const rows = Object.entries(eff.people)
    .filter(([, p]) => p.done > 0 || p.open > 0)
    .sort((a, b) => (b[1].efficiency ?? -1) - (a[1].efficiency ?? -1) || b[1].done - a[1].done)
  return (
    <>
      <Meta>
        Ефективност = колко от задачите на човека са свършени навреме, от всички свършени за периода и закъснелите на негово име сега.
        Закъсняла задача се брои на този, който я е поел. Натиснете човек за подробности.
      </Meta>
      <OnTimeRule />
      <Card><CardContent className="divide-y p-0">
        {rows.length === 0 ? <Empty>Няма свършени задачи за периода.</Empty> : rows.map(([id, p]) => {
          const tone = effTone(p.efficiency)
          const speed = speedWord(p.speed)
          const judged = p.onTime + p.late + p.openLate || 1
          const kinds = EFF_KINDS.filter(k => p.byKind[k]?.done).map(k => `${EFF_SHORT[k]} ${p.byKind[k]!.done}`).join(' · ')
          return (
            <Link key={id} href={drillHref({ person: id }, range)} className="block space-y-2 px-3 py-3 hover:bg-slate-50 sm:px-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-slate-900">{name(id)}</div>
                  {sub(id) && <Meta>{sub(id)}</Meta>}
                </div>
                <div className="shrink-0 text-right">
                  <div className={cn('text-lg font-semibold tabular-nums', tone ? TONE_TEXT[tone] : 'text-slate-400')}>
                    {p.efficiency == null ? '—' : `${p.efficiency} %`}
                  </div>
                  <Meta>ефективност</Meta>
                </div>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              </div>
              {p.efficiency != null && (
                <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                  <div className="h-full bg-emerald-500" style={{ width: `${(p.onTime / judged) * 100}%` }} />
                  <div className="h-full bg-red-500" style={{ width: `${(p.late / judged) * 100}%` }} />
                  <div className="h-full bg-amber-400" style={{ width: `${(p.openLate / judged) * 100}%` }} />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                <span className="text-slate-700">{p.done} свършени</span>
                {p.onTime > 0 && <span className="text-emerald-700">{p.onTime} навреме</span>}
                {p.late > 0 && <span className="font-medium text-red-700">{p.late} закъснели</span>}
                {p.openLate > 0 && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">след срока сега: {p.openLate}</span>}
                {p.open > p.openLate && <span className="text-slate-500">чакат го: {p.open - p.openLate}</span>}
                {speed && <span className={cn('text-sm', speed.tone === 'good' ? 'text-emerald-700' : speed.tone === 'bad' ? 'text-red-700' : 'text-slate-600')}>· {speed.text}</span>}
              </div>
              {kinds && <Meta>{kinds}</Meta>}
            </Link>
          )
        })}
      </CardContent></Card>
    </>
  )
}

/** Slower is bad: red up, green down. Under 15 % either way is no change. */
export function TimeChange({ pct, title }: { pct: number | null; title?: string }) {
  if (pct == null) return null
  if (Math.abs(pct) < 15) return <span className="text-xs text-slate-500" title={title}>без промяна</span>
  const slower = pct > 0
  return (
    <span title={title} className={cn('rounded-full px-1.5 py-0.5 text-xs font-medium', slower ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')}>
      {slower ? `▲ ${pct} % по-бавно` : `▼ ${-pct} % по-бързо`}
    </span>
  )
}

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="text-sm font-medium tabular-nums text-slate-900">{children}</div>
    </div>
  )
}

const slowed = (s: StageEff) => s.changePct != null && s.changePct >= 30 && s.done >= 3

/**
 * „Колко време отнема работата“ (Владимир, 2026-12-11): per step, how long it
 * usually takes in the period and against the one before, so a problem shows.
 * Tap a step for the weeks, the slowest and who.
 */
export function StagesSection({ eff, range, prevLabel }: { eff: Efficiency; range: Range; prevLabel: string }) {
  const kinds = EFF_KINDS.filter(k => k !== 'manual' || eff.stages.manual.done + eff.stages.manual.open > 0)
  const worse = kinds.filter(k => slowed(eff.stages[k]))
  const l = eff.label
  return (
    <Fold id="ceo-stages" title="Колко време отнема работата"
      count={worse.length ? `по-бавно: ${worse.map(k => EFF_SHORT[k]).join(', ')}` : undefined}
      hint="Колко време обикновено отнема всяка стъпка и дали се бави.">
      <Meta>„Обикновено“ е средната задача (половината са по-бързи). Сравнението е {prevLabel}. Натиснете стъпка за подробности.</Meta>
      <Card><CardContent className="divide-y p-0">
        {kinds.map(k => {
          const s = eff.stages[k]
          return (
            <Link key={k} href={drillHref({ kind: k }, range)} className="block space-y-1.5 px-3 py-3 hover:bg-slate-50 sm:px-4">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="min-w-[10rem] flex-1">
                  <div className="font-medium text-slate-900">{EFF_LABEL[k]}</div>
                  <Meta>{limitText(s.limit)}</Meta>
                </div>
                <Figure label="Обикновено отнема">
                  {formatDuration(s.median)}{' '}
                  <TimeChange pct={s.changePct} title={s.prevMedian != null ? `преди: ${formatDuration(s.prevMedian)}` : undefined} />
                </Figure>
                <Figure label="Свършени">{s.done}{s.late > 0 && <span className="ml-1.5 text-xs font-normal text-red-700">{s.late} бавни</span>}</Figure>
                <Figure label="Чакат сега">{s.open}{s.openLate > 0 && <span className="ml-1.5 text-xs font-normal text-red-700">{s.openLate} след срока</span>}</Figure>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
              </div>
              {k === 'label' && (l.wait != null || l.per10 != null || l.labels > 0) && (
                <Meta>
                  {[l.wait != null ? `чакане до първия етикет ${formatDuration(l.wait)}` : '',
                    l.work != null ? `самото етикетиране ${formatDuration(l.work)}` : '',
                    l.per10 != null ? `около ${l.per10.toLocaleString('bg-BG')} мин. на 10 етикета` : '',
                    l.labels > 0 ? `${l.labels.toLocaleString('bg-BG')} етикета за периода` : ''].filter(Boolean).join(' · ')}
                </Meta>
              )}
            </Link>
          )
        })}
      </CardContent></Card>
      {Object.keys(eff.usual).length === 0 && (
        <Note>Още има малко свършени задачи, затова „обичайното време“ не е изчислено. Ще се появи след поне 5 задачи от вид за 90 дни.</Note>
      )}
    </Fold>
  )
}
