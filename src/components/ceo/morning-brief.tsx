'use client'

import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlarmClock, ArrowRight, BellRing, ClipboardList, Hourglass, PackageX, Truck, UserPlus, Users } from 'lucide-react'
import type { BriefData, BriefTask } from '@/lib/ceo/brief-data'
import { remindedText } from '@/lib/ceo/brief'
import { TASK_LABEL, formatHours } from '@/lib/ceo/tasks-report'
import { Button } from '@/components/ui/button'
import { Empty, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'

/**
 * The CEO's morning brief on „Развитие“ (Владимир, 2026-12-04): what waits for
 * them, what is late and who has it, what nobody took, what stands still, and
 * who filed and did what since yesterday. Late tasks are reminded every
 * morning by themselves; „Напомни“ does it now, „Възложи“ gives it to someone.
 */

const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`

export function MorningBrief({ data, waiting }: { data: BriefData; waiting: ReactNode }) {
  const lateCount = data.late.length
  const stuck = data.noDriver.length + data.requests.reduce((n, r) => n + r.count, 0)

  return (
    <div className="space-y-6">
      <ul className="flex flex-wrap gap-2" aria-label="Накратко">
        <Chip tone={lateCount ? 'red' : 'green'} icon={AlarmClock}>{lateCount ? `${lateCount} закъсняват` : 'Нищо не закъснява'}</Chip>
        {data.unowned.length > 0 && <Chip tone="amber" icon={UserPlus}>{data.unowned.length} никой не е поел</Chip>}
        {stuck > 0 && <Chip tone="amber" icon={Hourglass}>{stuck} стоят без ход</Chip>}
        {data.acts.length > 0 && <Chip tone="slate" icon={Users}>{data.acts.length} души са работили от вчера</Chip>}
      </ul>

      {waiting}

      <Block title="Закъснява" count={lateCount ? `${lateCount}` : undefined}
        hint="Всяка сутрин в 7:00 който я има получава напомняне в „Задачи“; ако никой не я е поел — целият екип.">
        {data.tasksError ? <Note tone="warn">{data.tasksError}</Note>
          : lateCount === 0 ? <Note tone="success">Всичко е в срок.</Note>
          : <ul className="space-y-2">{data.late.map(t => <TaskRow key={t.key} t={t} data={data} />)}</ul>}
      </Block>

      {data.unowned.length > 0 && (
        <Block title="Никой не го е поел" count={`${data.unowned.length}`} hint="Още е в срок. Дайте го на някого, за да е ясно чие е.">
          <ul className="space-y-2">{data.unowned.map(t => <TaskRow key={t.key} t={t} data={data} />)}</ul>
        </Block>
      )}

      <Block title="Застоява">
        <div className="space-y-3">
          {data.noDriver.length > 0 && (
            <ul className="space-y-2">
              {data.noDriver.map(t => (
                <Line key={t.key} icon={Truck} href={t.href} cta="Избери шофьор">
                  <span className="font-medium">{t.title}</span>: опакован, няма шофьор от {formatHours(t.waited)}
                </Line>
              ))}
            </ul>
          )}
          {data.requests.length > 0 && (
            <ul className="space-y-2">
              {data.requests.map(r => (
                <Line key={r.storeId} icon={ClipboardList} href="/requests" cta="Заявки">
                  <span className="font-medium">{r.name}</span>: {r.count} {r.count === 1 ? 'заявка чака' : 'заявки чакат'} отговор повече от ден
                </Line>
              ))}
            </ul>
          )}
          {data.stale.length > 0 ? (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 text-sm text-slate-700"><PackageX className="h-4 w-4 text-slate-500" />Стока без продажба над {data.staleDays} дни, по покупна цена:</p>
              <ul className="flex flex-wrap gap-2">
                {data.stale.map(s => (
                  <li key={s.storeId} className="rounded-lg border bg-white px-3 py-1.5 text-sm">
                    <span className="font-medium">{s.name}</span> · {s.count} прод. · <span className="tabular-nums font-semibold">{eur(s.value)}</span>
                  </li>
                ))}
              </ul>
              <Meta>Кои точно — по-долу, в „Какво застоява“. Продавачите ги виждат сутрин в Каса като предложения.</Meta>
            </div>
          ) : data.noDriver.length === 0 && data.requests.length === 0 ? <Note tone="success">Нищо не стои без ход.</Note> : null}
        </div>
      </Block>

      <Block title="Вчера и днес: кой какво е подал" count={data.acts.length ? `${data.acts.length} души` : undefined}>
        {data.acts.length === 0 ? <Empty className="rounded-xl border bg-white">Няма записани заявки, сигнали и стъпки по доставките.</Empty> : (
          <ul className="divide-y rounded-xl border bg-white">
            {data.acts.map(a => (
              <li key={a.userId} className="flex flex-col gap-0.5 px-3 py-2.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="shrink-0 font-medium text-slate-900 sm:w-40 sm:truncate">{a.name}</span>
                <span className="text-sm text-slate-700">{a.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Block>
    </div>
  )
}

const CHIP = {
  red: 'bg-red-100 text-red-800',
  amber: 'bg-amber-100 text-amber-900',
  green: 'bg-emerald-50 text-emerald-800',
  slate: 'bg-slate-100 text-slate-800',
}

function Chip({ tone, icon: Icon, children }: { tone: keyof typeof CHIP; icon: React.ComponentType<{ className?: string }>; children: ReactNode }) {
  return (
    <li className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold', CHIP[tone])}>
      <Icon className="h-4 w-4" />{children}
    </li>
  )
}

function Block({ title, count, hint, children }: { title: string; count?: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <SectionTitle count={count}>{title}</SectionTitle>
      {hint && <Meta>{hint}</Meta>}
      {children}
    </section>
  )
}

function Line({ icon: Icon, href, cta, children }: { icon: React.ComponentType<{ className?: string }>; href: string; cta: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-white p-3 sm:flex-row sm:items-center">
      <p className="flex min-w-0 flex-1 items-start gap-2 text-sm text-slate-800">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" /><span className="min-w-0 break-words">{children}</span>
      </p>
      <Link href={href} className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50">
        {cta}<ArrowRight className="h-4 w-4" />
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
    <li className={cn('rounded-xl border bg-white p-3 shadow-sm', t.over != null ? 'border-red-200' : 'border-slate-200')}>
      <div className="flex flex-wrap items-center gap-1.5">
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
      <p className="text-sm text-slate-700">Чака: <span className="font-medium">{t.waitsFor}</span>{t.deadline != null && <span className="whitespace-nowrap text-slate-500"> · срок {formatHours(t.deadline)}</span>}</p>
      {reminded && <Meta className="mt-0.5 flex items-center gap-1"><BellRing className="h-3.5 w-3.5" />{reminded}</Meta>}

      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="h-10 flex-1 gap-1.5 sm:flex-none" disabled={busy} onClick={remind}>
          <BellRing className="h-4 w-4" />Напомни
        </Button>
        {t.candidates.length > 0 && !picking && (
          <Button type="button" variant="outline" className="h-10 flex-1 gap-1.5 sm:flex-none" disabled={busy} onClick={() => setPicking(true)}>
            <UserPlus className="h-4 w-4" />{t.ownerId ? 'Възложи на друг' : 'Възложи'}
          </Button>
        )}
        <Link href={t.href} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:flex-none">
          Отвори<ArrowRight className="h-4 w-4" />
        </Link>
      </div>

      {picking && (
        <div className="mt-2 flex flex-col gap-2 rounded-lg bg-slate-50 p-2.5 sm:flex-row sm:items-center">
          <label className="sr-only" htmlFor={`who-${t.key}`}>На кого</label>
          <select id={`who-${t.key}`} value={who} onChange={e => setWho(e.target.value)}
            className="h-10 min-w-0 flex-1 rounded-lg border bg-white px-2 text-sm">
            <option value="">На кого?</option>
            {t.candidates.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <div className="flex gap-2">
            <Button type="button" className="h-10 flex-1" disabled={busy || !who} onClick={assign}>Възложи</Button>
            <Button type="button" variant="ghost" className="h-10" disabled={busy} onClick={() => setPicking(false)}>Отказ</Button>
          </div>
        </div>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={cn('mt-1.5 text-sm', msg.ok ? 'text-emerald-700' : 'text-red-700')}>{msg.text}</p>}
    </li>
  )
}
