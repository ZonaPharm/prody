'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Fold } from '@/components/ui/fold'
import { SectionTitle, Hint, Note, Meta, Empty } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { RESERVE_MAX, RESERVE_MIN, SKIP_LABEL, STATUS_LABEL, type PlanRow, type ShopStockPlan } from '@/lib/shop-stock/plan'
import type { ShopStockSettings as Saved } from '@/lib/shop-stock/sync'

type View =
  | { ready: false; configured: boolean }
  | { ready: true; configured: false; settings: Saved }
  | { ready: true; configured: true; settings: Saved; plan: ShopStockPlan }

type Message = { tone: 'success' | 'danger' | 'warn'; text: string } | null
type Filter = 'change' | 'all' | 'skip'

/**
 * Настройки → Онлайн магазин → Наличности към сайта.
 * Стъпки: резерв → преглед на промените → изпращане (с потвърждение) → „Автоматично“.
 * Зареждането само чете; в сайта се пише само от бутона или от „Автоматично“.
 */
export function ShopStockSettings() {
  const [view, setView] = useState<View | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reserve, setReserve] = useState('')
  const [previewReserve, setPreviewReserve] = useState<number | null>(null)
  const [busy, setBusy] = useState<'load' | 'save' | 'push' | 'auto' | null>('load')
  const [confirming, setConfirming] = useState(false)
  const [message, setMessage] = useState<Message>(null)
  const [filter, setFilter] = useState<Filter>('change')

  const load = useCallback(async (r?: number) => {
    setBusy('load')
    setLoadError(null)
    try {
      const res = await fetch(`/api/shop-stock${r != null ? `?reserve=${r}` : ''}`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setLoadError(data.error || 'Прегледът не можа да се зареди.'); return }
      setView(data)
      if (data.ready && r == null) setReserve(String(data.settings.reserve))
      setPreviewReserve(r ?? null)
    } catch {
      setLoadError('Няма връзка. Опитайте пак.')
    } finally {
      setBusy(null)
    }
  }, [])

  // First load: the state already says „loading“, so nothing is set before the answer.
  useEffect(() => {
    let alive = true
    fetch('/api/shop-stock', { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
      .then(({ ok, data }) => {
        if (!alive) return
        if (!ok) { setLoadError(data.error || 'Прегледът не можа да се зареди.'); return }
        setView(data)
        if (data.ready) setReserve(String(data.settings.reserve))
      })
      .catch(() => { if (alive) setLoadError('Няма връзка. Опитайте пак.') })
      .finally(() => { if (alive) setBusy(null) })
    return () => { alive = false }
  }, [])

  if (!view) {
    return (
      <Card><CardContent className="space-y-3 pt-6">
        <SectionTitle>Наличности към сайта</SectionTitle>
        {loadError
          ? <><Note tone="danger" small>{loadError}</Note><Button variant="outline" size="sm" onClick={() => load()}>Опитай пак</Button></>
          : <Meta>Питам сайта какво показва сега…</Meta>}
      </CardContent></Card>
    )
  }

  if (!view.ready) {
    return (
      <Card><CardContent className="space-y-3 pt-6">
        <SectionTitle>Наличности към сайта</SectionTitle>
        <Note tone="warn" small>Тази част още не е включена в базата. Ще заработи след обновяването.</Note>
      </CardContent></Card>
    )
  }

  const settings = view.settings
  const savedReserve = settings.reserve
  const typed = Number(reserve)
  const reserveValid = reserve.trim() !== '' && Number.isInteger(typed) && typed >= RESERVE_MIN && typed <= RESERVE_MAX
  const reserveChanged = reserveValid && typed !== savedReserve
  const plan = view.configured ? view.plan : null
  // The button sends with the SAVED reserve; a preview of an unsaved one must not look sendable.
  const previewIsSaved = previewReserve == null || previewReserve === savedReserve

  async function put(body: { auto_enabled: boolean; reserve: number }, what: 'save' | 'auto') {
    setBusy(what)
    setMessage(null)
    try {
      const res = await fetch('/api/shop-stock', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setMessage({ tone: 'danger', text: data.error || 'Не можа да се запише' }); return false }
      return true
    } catch {
      setMessage({ tone: 'danger', text: 'Няма връзка. Опитайте пак.' })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function saveReserve() {
    if (!reserveValid) return
    if (await put({ auto_enabled: settings.auto_enabled, reserve: typed }, 'save')) {
      setMessage({ tone: 'success', text: `Резервът е ${typed} бр.` })
      await load()
    }
  }

  async function toggleAuto(on: boolean) {
    if (await put({ auto_enabled: on, reserve: savedReserve }, 'auto')) {
      setMessage({ tone: 'success', text: on ? 'Включено: на всеки 30 минути се пращат промените.' : 'Изключено: сайтът се обновява само с бутона.' })
      await load()
    }
  }

  async function push() {
    setBusy('push')
    setMessage(null)
    try {
      const res = await fetch('/api/shop-stock', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setMessage({ tone: 'danger', text: data.error || 'Не мина' }); return }
      setMessage(data.result?.failed
        ? { tone: 'warn', text: `Изпратено: ${data.summary}. Вижте долу кои не минаха.` }
        : { tone: 'success', text: `Изпратено: ${data.summary}.` })
    } catch {
      setMessage({ tone: 'danger', text: 'Няма връзка. Сайтът може да е обновен частично: заредете прегледа пак.' })
    } finally {
      setConfirming(false)
      setBusy(null)
    }
    await load()
  }

  const rows = plan ? plan.rows.filter(r => filter === 'all' || r.action === filter) : []
  const n = plan?.changes.length ?? 0

  return (
    <Card>
      <CardContent className="space-y-5 pt-6">
        <SectionTitle>Наличности към сайта</SectionTitle>
        <Hint small>
          Сайтът zonapharm.com показва „Наличен“ или „Изчерпан“ според свободното в Офиса, без бройки.
          Пипат се само продуктите, качени в сайта от Prody.
        </Hint>

        {!view.configured && (
          <Note tone="info" small>Сайтът не е свързан на този сървър (липсват ключовете за WooCommerce). Прегледът работи само на истинския Prody.</Note>
        )}

        {/* 1. Резерв */}
        <div className="space-y-2">
          <p className="text-sm font-medium">1. Резерв за Офиса</p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="number" inputMode="numeric" min={RESERVE_MIN} max={RESERVE_MAX}
              value={reserve}
              onChange={e => setReserve(e.target.value)}
              className="h-11 w-24 text-base"
              aria-label="Резерв в бройки"
            />
            <span className="text-sm text-slate-600">бр.</span>
            {reserveChanged && (
              <>
                <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => load(typed)}>Виж какво ще стане</Button>
                <Button size="sm" disabled={busy !== null} onClick={saveReserve}>{busy === 'save' ? 'Запис…' : 'Запази'}</Button>
              </>
            )}
          </div>
          <Meta>
            {reserveValid
              ? `„Наличен“ е, когато в Офиса има поне ${typed + 1} свободни бр. (свободни = без вързаното за доставки и пратки).`
              : `Цяло число от ${RESERVE_MIN} до ${RESERVE_MAX}.`}
          </Meta>
        </div>

        {/* 2. Преглед */}
        {plan && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">2. Какво ще се смени в сайта</p>
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={() => load(previewIsSaved ? undefined : previewReserve!)}>
                {busy === 'load' ? 'Зареждане…' : 'Обнови прегледа'}
              </Button>
            </div>
            {!previewIsSaved && (
              <Note tone="warn" small>Това е прегледът с резерв {previewReserve} бр. Запазете резерва, за да може да се изпрати.</Note>
            )}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Count label="ще станат Изчерпан" value={plan.counts.to_outofstock} tone={plan.counts.to_outofstock ? 'red' : 'plain'} />
              <Count label="ще станат Наличен" value={plan.counts.to_instock} tone={plan.counts.to_instock ? 'green' : 'plain'} />
              <Count label="без промяна" value={plan.counts.same} tone="plain" />
              <Count label="не се пипат" value={plan.counts.skipped} tone="plain" />
            </div>

            <div className="flex flex-wrap gap-1" role="tablist" aria-label="Кои да се виждат">
              {([['change', `Промени (${n})`], ['all', `Всички (${plan.rows.length})`], ['skip', `Не се пипат (${plan.counts.skipped})`]] as const).map(([v, label]) => (
                <Button key={v} size="sm" variant={filter === v ? 'default' : 'outline'} onClick={() => setFilter(v)} role="tab" aria-selected={filter === v}>
                  {label}
                </Button>
              ))}
            </div>

            {rows.length === 0
              ? <Empty>{filter === 'change' ? 'Сайтът вече показва точно това, което има в Офиса.' : 'Няма такива.'}</Empty>
              : (
                <ul className="divide-y rounded-md border">
                  {rows.map(r => <Row key={r.product_id} r={r} />)}
                </ul>
              )}
          </div>
        )}

        {/* 3. Изпрати */}
        {plan && (
          <div className="space-y-2">
            <p className="text-sm font-medium">3. Изпрати към сайта</p>
            {!confirming ? (
              <Button
                className="h-11 w-full sm:w-auto"
                disabled={busy !== null || n === 0 || !previewIsSaved}
                onClick={() => { setConfirming(true); setMessage(null) }}
              >
                {n === 0 ? 'Няма какво да се изпрати' : `Изпрати ${n} ${n === 1 ? 'промяна' : 'промени'} към сайта`}
              </Button>
            ) : (
              <Note tone="warn">
                <p className="font-medium">{n} {n === 1 ? 'продукт' : 'продукта'} в zonapharm.com ще сменят „Наличен“ / „Изчерпан“.</p>
                <p className="mt-1 text-xs">Пращат се наличностите в момента на натискането, не на прегледа. Цени, снимки и текстове не се пипат.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy !== null} onClick={push}>{busy === 'push' ? 'Изпращане…' : 'Да, изпрати'}</Button>
                  <Button size="sm" variant="outline" disabled={busy === 'push'} onClick={() => setConfirming(false)}>Откажи</Button>
                </div>
              </Note>
            )}
          </div>
        )}

        {/* 4. Автоматично */}
        <div className="space-y-2">
          <p className="text-sm font-medium">4. Автоматично</p>
          <label className={cn('flex items-start gap-3 rounded-md border p-3 text-sm', settings.last_run_at ? 'cursor-pointer' : 'opacity-60')}>
            <Checkbox
              checked={settings.auto_enabled}
              disabled={busy !== null || (!settings.last_run_at && !settings.auto_enabled)}
              onCheckedChange={v => toggleAuto(v === true)}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">Обновявай сайта сам на всеки 30 минути</span>
              <span className="block text-muted-foreground">
                {settings.last_run_at
                  ? 'Пращат се само промените. Всяко изпращане с промени влиза в Логове.'
                  : 'Включва се след първото изпращане с бутона.'}
              </span>
            </span>
          </label>
          {settings.last_run_at && (
            <Meta>
              Последно: {new Date(settings.last_run_at).toLocaleString('bg-BG', { timeZone: 'Europe/Sofia', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {' '}({settings.last_run_kind === 'auto' ? 'автоматично' : 'ръчно'})
              {settings.last_result ? ` · ${lastText(settings.last_result)}` : ''}
            </Meta>
          )}
          {settings.last_result?.errors?.length ? (
            <Note tone="danger" small>
              <p className="font-medium">Не минаха последния път:</p>
              <ul className="mt-1 list-disc pl-4">
                {settings.last_result.errors.map(e => <li key={e.id}>{e.name}: {e.error}</li>)}
              </ul>
            </Note>
          ) : null}
        </div>

        {message && <Note tone={message.tone} small>{message.text}</Note>}

        {plan && plan.unlinked.length > 0 && (
          <Fold id="shop-stock-unlinked" title="В сайта, но не са в Prody" count={`${plan.unlinked.length}`}
            hint="Тези продукти не се пипат. Качете ги от Prody, ако искате и те да следват Офиса.">
            <Meta>Не се пипат. За да следват наличността в Офиса, трябва да са качени в сайта от Prody (бутонът в продукта).</Meta>
            <ul className="divide-y rounded-md border text-sm">
              {plan.unlinked.map(u => (
                <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <span className="min-w-0 break-words">{u.name}{u.status !== 'publish' ? <Meta as="span"> · {u.status === 'draft' ? 'чернова' : u.status}</Meta> : null}</span>
                  <StatusBadge status={u.stock_status} />
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </CardContent>
    </Card>
  )
}

function lastText(r: { to_instock: number; to_outofstock: number; failed: number }) {
  if (!r.to_instock && !r.to_outofstock && !r.failed) return 'без промени'
  const parts: string[] = []
  if (r.to_outofstock) parts.push(`${r.to_outofstock} → Изчерпан`)
  if (r.to_instock) parts.push(`${r.to_instock} → Наличен`)
  if (r.failed) parts.push(`${r.failed} не минаха`)
  return parts.join(', ')
}

function Count({ label, value, tone }: { label: string; value: number; tone: 'red' | 'green' | 'plain' }) {
  return (
    <div className={cn('rounded-md border px-3 py-2',
      tone === 'red' && 'border-red-200 bg-red-50', tone === 'green' && 'border-emerald-200 bg-emerald-50')}>
      <p className={cn('text-xl font-semibold', tone === 'red' && 'text-red-700', tone === 'green' && 'text-emerald-700')}>{value}</p>
      <p className="text-xs text-slate-600">{label}</p>
    </div>
  )
}

function StatusBadge({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-slate-400">—</span>
  const cls = status === 'instock' ? 'bg-emerald-100 text-emerald-800' : status === 'outofstock' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'
  return <span className={cn('whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium', cls)}>{STATUS_LABEL[status] || status}</span>
}

function Row({ r }: { r: PlanRow }) {
  return (
    <li className="flex flex-col gap-1 px-3 py-2 sm:flex-row sm:items-center sm:gap-3">
      <div className="min-w-0 flex-1">
        <Link href={`/catalog/${r.product_id}`} className="break-words text-sm font-medium hover:underline">{r.name}</Link>
        <Meta>
          В Офиса свободни: {r.free} бр.
          {r.shop_name && r.shop_name !== r.name ? ` · в сайта: „${r.shop_name}“` : ''}
        </Meta>
      </div>
      <div className="flex items-center gap-1.5 text-sm">
        {r.action === 'skip' ? (
          <Meta as="span">{SKIP_LABEL[r.skip_reason!]}</Meta>
        ) : (
          <>
            <StatusBadge status={r.current} />
            {r.action === 'change' && <><span aria-hidden className="text-slate-400">→</span><span className="sr-only">ще стане</span><StatusBadge status={r.target} /></>}
          </>
        )}
      </div>
    </li>
  )
}
