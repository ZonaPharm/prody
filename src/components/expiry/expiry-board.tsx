'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, PackageX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ExpiryInput } from '@/components/products/expiry-input'
import { Hint, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { LEVEL_NUM, STORE_TEXT, WAREHOUSE_TEXT, daysText, itemDateText, type ExpiryLevel } from '@/lib/expiry/expiry'
import type { ExpiryPageData, ExpiryRowView } from '@/lib/expiry/page-data'
import { cn } from '@/lib/utils'

/**
 * „Срок на годност“: the store's products whose date is near or past, each with
 * one thing to do. Expiring: „Видях“ (comes back at 30 days). Expired: take the
 * units out of sale. Received without a date: type the date from the pack, or
 * take them out of sale. Phone first: one column of cards.
 */
export function ExpiryBoard({ data, basePath }: { data: ExpiryPageData; basePath: string }) {
  const noDate = data.rows.filter(r => r.auto)
  const expired = data.rows.filter(r => r.level === 'expired' && !r.auto)
  const urgent = data.rows.filter(r => r.level === 'urgent')
  const soon = data.rows.filter(r => r.level === 'soon')
  const store = data.stores.find(s => s.id === data.storeId)?.name ?? ''
  const say = data.warehouse ? WAREHOUSE_TEXT : STORE_TEXT
  const open = noDate.length + expired.length + urgent.filter(r => !r.seen).length + soon.filter(r => !r.seen).length

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Срок на годност"
        intro={`Какво изтича скоро и какво е изтекло в ${store}. Предупреждаваме 60 и 30 дни преди срока.`}
      />

      {data.stores.length > 1 && (
        <nav aria-label="Обект" className="flex flex-wrap gap-2">
          {data.stores.map(s => (
            <Link
              key={s.id}
              href={`${basePath}?store=${s.id}`}
              className={cn('inline-flex min-h-9 items-center rounded-full border px-3 text-sm',
                s.id === data.storeId ? 'border-primary bg-primary text-primary-foreground' : 'bg-white text-slate-800 hover:bg-slate-50')}
            >
              {s.name}
            </Link>
          ))}
        </nav>
      )}

      {data.rows.length === 0 ? (
        <Note tone="success">Няма продукти със срок до 60 дни или изтекъл.</Note>
      ) : open === 0 ? (
        <Note tone="success">Всичко е прегледано. Продуктите остават в списъка, докато се продадат.</Note>
      ) : null}

      <Group title="Без въведен срок" rows={noDate} storeId={data.storeId}
        hint="При приемането не е въведен срок, затова се брои за изтекъл. Погледнете опаковката: въведете срока или извадете бройките." />
      <Group title="Изтекъл срок" rows={expired} storeId={data.storeId}
        hint={`${say.expired} Причина: „Изтекъл срок“.`} />
      <Group title="Изтичат до 30 дни" rows={urgent} storeId={data.storeId}
        hint={data.warehouse ? say.urgent : `${say.urgent} Показват се и в „Днес може да предложите“ в касата.`} />
      <Group title="Изтичат до 60 дни" rows={soon} storeId={data.storeId}
        hint={`${say.soon} След „Видях“ ще напомним пак 30 дни преди срока.`} />
    </div>
  )
}

function Group({ title, rows, storeId, hint }: { title: string; rows: ExpiryRowView[]; storeId: string; hint: string }) {
  if (rows.length === 0) return null
  const units = rows.reduce((n, r) => n + r.quantity, 0)
  return (
    <section className="space-y-3">
      <SectionTitle count={`${rows.length} · ${units} бр.`}>{title}</SectionTitle>
      <Hint>{hint}</Hint>
      <ul className="space-y-3">
        {rows.map(r => <Row key={`${r.product_id}|${r.expiry_date}|${r.delivery_item_id ?? ''}`} row={r} storeId={storeId} />)}
      </ul>
    </section>
  )
}

const TONE: Record<ExpiryLevel, string> = {
  expired: 'border-red-200',
  urgent: 'border-amber-300',
  soon: 'border-slate-200',
}

function Row({ row, storeId }: { row: ExpiryRowView; storeId: string }) {
  return (
    <li className={cn('rounded-xl border bg-white p-4 shadow-sm', TONE[row.level], row.seen && 'opacity-70')} data-testid="expiry-row">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 break-words text-base font-semibold leading-snug text-slate-900">{row.name}</p>
        <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-sm font-medium tabular-nums text-slate-800">{row.quantity} бр.</span>
      </div>
      <p className={cn('mt-1 text-sm', row.level === 'expired' ? 'text-red-700' : row.level === 'urgent' ? 'text-amber-800' : 'text-slate-700')}>
        {itemDateText(row)}{row.auto ? '' : ` · ${daysText(row.days)}`}
      </p>
      <div className="mt-3">
        {row.auto ? <NoDateActions row={row} storeId={storeId} />
          : row.level === 'expired' ? <WriteOff row={row} storeId={storeId} />
          : <Seen row={row} storeId={storeId} />}
      </div>
    </li>
  )
}

async function post(url: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (res.ok) return null
    const json = await res.json().catch(() => ({}))
    return json.error || 'Не мина. Опитайте пак.'
  } catch {
    return 'Няма връзка. Опитайте пак.'
  }
}

function Seen({ row, storeId }: { row: ExpiryRowView; storeId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (row.seen) return <Meta className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" />Видяно</Meta>
  return (
    <div className="space-y-2">
      <Button type="button" className="h-11 w-full gap-2 sm:w-auto sm:px-5" disabled={busy} data-testid="expiry-seen" onClick={async () => {
        setBusy(true)
        setError(await post('/api/expiry/seen', {
          store_id: storeId, product_id: row.product_id, expiry_date: row.expiry_date, level: LEVEL_NUM[row.level],
        }))
        setBusy(false)
        router.refresh()
      }}>
        <Check className="h-4 w-4" />Видях
      </Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}

/** How many to take out (all by default), then one more press to be sure: units leave the stock. */
function WriteOff({ row, storeId }: { row: ExpiryRowView; storeId: string }) {
  const router = useRouter()
  const [qty, setQty] = useState(String(row.quantity))
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const n = Number(qty)
  const valid = Number.isInteger(n) && n > 0 && n <= row.quantity

  return (
    <div className="space-y-2">
      {sure ? (
        <div className="space-y-2 rounded-lg bg-red-50 p-3">
          <p className="text-sm font-medium text-red-900">{n} бр. излизат от наличността с причина „Изтекъл срок“. Извадени ли са от рафта?</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="h-11 flex-1 gap-2 bg-red-600 hover:bg-red-700 sm:flex-none sm:px-5" disabled={busy} data-testid="expiry-write-off-yes" onClick={async () => {
              setBusy(true)
              const err = await post('/api/expiry/write-off', { store_id: storeId, product_id: row.product_id, expiry_date: row.expiry_date, quantity: n })
              setError(err)
              setBusy(false)
              setSure(false)
              router.refresh()
            }}>
              <PackageX className="h-4 w-4" />Да, извадени са
            </Button>
            <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={() => setSure(false)}>Не още</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm text-slate-700">
            <span className="mb-1 block">Колко бройки</span>
            <Input type="number" inputMode="numeric" min={1} max={row.quantity} value={qty} onChange={e => setQty(e.target.value)} className="h-11 w-24" aria-label="Колко бройки" />
          </label>
          <Button type="button" variant="outline" className="h-11 gap-2 border-red-300 text-red-700 hover:bg-red-50" disabled={!valid} data-testid="expiry-write-off" onClick={() => setSure(true)}>
            <PackageX className="h-4 w-4" />Извади от продажба
          </Button>
        </div>
      )}
      {!valid && !sure && <p className="text-sm text-red-700">Между 1 и {row.quantity}.</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}

/** A line received without a date: type the one from the pack, or take the units out. */
function NoDateActions({ row, storeId }: { row: ExpiryRowView; storeId: string }) {
  const router = useRouter()
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [out, setOut] = useState(false)

  if (out) return <WriteOff row={row} storeId={storeId} />
  return (
    <div className="space-y-2">
      <form className="flex flex-wrap items-end gap-2" onSubmit={async e => {
        e.preventDefault()
        setBusy(true)
        const err = await post('/api/expiry/date', { store_id: storeId, delivery_item_id: row.delivery_item_id, expiry: date })
        setError(err)
        setBusy(false)
        if (!err) router.refresh()
      }}>
        <label className="text-sm text-slate-700">
          <span className="mb-1 block">Срок от опаковката</span>
          <ExpiryInput value={date} onChange={setDate} placeholder="05.2027" className="w-40" inputClassName="h-11" aria-label="Срок от опаковката" />
        </label>
        <Button type="submit" className="h-11 gap-2" disabled={busy || date.trim() === ''} data-testid="expiry-set-date">
          <Check className="h-4 w-4" />Въведи срока
        </Button>
        <Button type="button" variant="ghost" className="h-11 text-red-700" disabled={busy} onClick={() => setOut(true)}>Извади от продажба</Button>
      </form>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
