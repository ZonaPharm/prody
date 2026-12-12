'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Meta, Note } from '@/components/ui/text'
import { PctBadge } from './store-row'
import { change, type Range } from '@/lib/shop-orders/summary'
import type { Site, SiteSum, Traffic, TrafficRow } from '@/lib/site-traffic/umami'
import type { SiteRow } from '@/lib/site-traffic/sites-db'
import type { PublicUmamiSettings } from '@/lib/site-traffic/settings-db'

const n = (v: number) => v.toLocaleString('bg-BG')

export function VisitRows({ title, rows, limit = 8 }: { title: string; rows: TrafficRow[]; limit?: number }) {
  const [all, setAll] = useState(false)
  const total = rows.reduce((a, r) => a + r.visits, 0)
  if (rows.length === 0) return null
  const shown = all ? rows : rows.slice(0, limit)
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{title}</div>
      <ul className="divide-y rounded-lg border">
        {shown.map(r => (
          <li key={r.key} className="flex min-w-0 items-center gap-3 px-3 py-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-slate-900" title={r.label}>{r.label}</span>
              <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                <span className="block h-full rounded-full bg-sky-500/70" style={{ width: `${Math.max(2, total ? (r.visits / total) * 100 : 0)}%` }} />
              </span>
            </span>
            <span className="shrink-0 text-right text-sm tabular-nums text-slate-900">{n(r.visits)}</span>
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <button type="button" onClick={() => setAll(a => !a)} className="text-sm text-primary hover:underline">
          {all ? 'Покажи по-малко' : `Покажи всички (${rows.length})`}
        </button>
      )}
    </div>
  )
}

/** One site's visits in full: totals line and where visitors come from. */
export function TrafficBody({ t }: { t: Traffic }) {
  if (t.totals.visits === 0) return <Empty>Няма посещения за периода.</Empty>
  return (
    <div className="space-y-3">
      <Meta>
        {n(t.totals.visits)} посещения, {n(t.totals.visitors)} различни посетители, {n(t.totals.pageviews)} отворени страници
        {`, ${Math.round((t.totals.bounces / t.totals.visits) * 100)} % си тръгват след една страница`}.
      </Meta>
      <VisitRows title="Откъде идват посетителите" rows={t.channels} />
      <VisitRows title="Сайтове, които препращат" rows={t.referrers} />
      <VisitRows title="Първа отворена страница" rows={t.entries} />
      <VisitRows title="Устройство" rows={t.devices} />
    </div>
  )
}

/** The other sites that count: visits each, a click opens one site in full. */
export function OtherSites({ sites, range, prevLabel }: { sites: SiteSum[]; range: Range; prevLabel: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const [detail, setDetail] = useState<Record<string, (Traffic & { site: Site }) | { error: string }>>({})

  const toggle = (id: string) => {
    if (open === id) { setOpen(null); return }
    setOpen(id)
    if (detail[id]) return
    fetch(`/api/ceo/site-traffic?from=${range.from}&to=${range.to}&site=${encodeURIComponent(id)}`)
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Не се зареди'); return d })
      .then(d => setDetail(x => ({ ...x, [id]: d })))
      .catch(e => setDetail(x => ({ ...x, [id]: { error: e instanceof Error ? e.message : 'Не се зареди' } })))
  }

  if (sites.length === 0) return <Empty>Няма отметнати други сайтове. Отметнете ги в „Настройки на Umami“.</Empty>
  return (
    <ul className="divide-y rounded-lg border">
      {sites.map(s => {
        const d = detail[s.id]
        return (
          <li key={s.id}>
            <button type="button" onClick={() => toggle(s.id)} aria-expanded={open === s.id}
              className="flex w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-slate-50">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-slate-900">{s.name}</span>
                {s.domain && s.domain !== s.name && <span className="block truncate text-xs text-slate-500">{s.domain}</span>}
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-sm font-medium tabular-nums text-slate-900">{n(s.visits)}</span>
                <PctBadge value={s.prevVisits != null ? change(s.visits, s.prevVisits) : null} title={prevLabel} />
              </span>
            </button>
            {open === s.id && (
              <div className="border-t bg-slate-50/50 p-3">
                {!d ? <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Чете…</p>
                  : 'error' in d ? <Note tone="warn" small>{d.error}</Note>
                    : <TrafficBody t={d} />}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Which sites count: a tick each; a new one is off and marked „нов“ until decided. */
export function SiteTicks({ sites, onChanged }: { sites: SiteRow[]; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const set = async (id: string, included: boolean) => {
    setBusy(id); setError('')
    try {
      const r = await fetch('/api/ceo/site-traffic', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, included }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      onChanged()
    } catch (e) { setError(e instanceof Error ? e.message : 'Не се записа') } finally { setBusy(null) }
  }
  if (sites.length === 0) return <Empty>Umami не показа сайтове.</Empty>
  return (
    <div className="space-y-2">
      <ul className="divide-y rounded-lg border">
        {sites.map(s => (
          <li key={s.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={s.included} disabled={s.isShop || busy === s.id}
                onChange={e => set(s.id, e.target.checked)} />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="truncate text-sm font-medium text-slate-900">{s.name}</span>
                  {s.isShop && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-xs text-sky-800">магазинът</span>}
                  {s.isNew && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">нов</span>}
                </span>
                {s.domain && s.domain !== s.name && <span className="block truncate text-xs text-slate-500">{s.domain}</span>}
              </span>
              {busy === s.id && <Loader2 className="h-4 w-4 animate-spin text-slate-400" aria-hidden />}
            </label>
          </li>
        ))}
      </ul>
      {error && <Note tone="danger" small>{error}</Note>}
      <Meta>Сайтът на магазина се брои винаги (сравнява се с поръчките). Нов сайт в Umami идва неотметнат.</Meta>
    </div>
  )
}

/** Address, user and password or API key of Umami. The password and the key are never shown back. */
export function UmamiSettingsForm({ onSaved }: { onSaved: () => void }) {
  const [s, setS] = useState<PublicUmamiSettings | null>(null)
  const [form, setForm] = useState({ url: '', username: '', password: '', api_key: '', website_id: '' })
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetch('/api/ceo/umami-settings')
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Не се зареди'); return d as PublicUmamiSettings })
      .then(d => { setS(d); setForm({ url: d.url, username: d.username, password: '', api_key: '', website_id: d.website_id }) })
      .catch(e => setError(e instanceof Error ? e.message : 'Не се зареди'))
  }, [])

  const save = async (extra: Record<string, boolean> = {}) => {
    setBusy(true); setError(''); setSaved(false)
    try {
      const r = await fetch('/api/ceo/umami-settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, ...extra }) })
      const d = await r.json()
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      setS(d); setForm(f => ({ ...f, password: '', api_key: '' })); setSaved(true)
      onSaved()
    } catch (e) { setError(e instanceof Error ? e.message : 'Не се записа') } finally { setBusy(false) }
  }

  const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block space-y-1">
      <span className="text-sm text-slate-700">{label}</span>
      <Input value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} {...props} />
    </label>
  )

  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); save() }}>
      {s && (
        <Meta>
          {s.source === 'prody' ? 'Ползват се настройките, записани тук.' : s.source === 'env' ? 'Сега се ползват настройките от Vercel. Записаните тук ще са с предимство.' : 'Umami още не е свързан.'}
        </Meta>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {field('url', 'Адрес на Umami', { placeholder: 'https://analytics…', inputMode: 'url', autoComplete: 'off' })}
        {field('website_id', 'ID на сайта на магазина (по избор)', { placeholder: 'намира се сам по адреса на магазина', autoComplete: 'off' })}
        {field('username', 'Потребител', { autoComplete: 'off' })}
        {field('password', 'Парола', { type: 'password', autoComplete: 'new-password', placeholder: s?.password_set ? 'записана — празно я пази' : '' })}
        {field('api_key', 'API ключ (вместо потребител и парола)', { type: 'password', autoComplete: 'off', placeholder: s?.api_key_set ? 'записан — празно го пази' : 'umami_…' })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />}Запиши</Button>
        {s?.password_set && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => save({ clear_password: true })}>Махни паролата</Button>}
        {s?.api_key_set && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => save({ clear_api_key: true })}>Махни ключа</Button>}
        {saved && <span className="text-sm text-emerald-700">Записано. Посещенията се зареждат наново.</span>}
      </div>
      {error && <Note tone="danger" small>{error}</Note>}
      <Meta>Паролата и ключът не се показват след запис. С API ключ не трябват потребител и парола.</Meta>
    </form>
  )
}
