'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Empty, Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { postJson } from '@/components/deliveries/checklist-ui'
import { formatDispatchNumber } from '@/lib/client-dispatch/schema'
import { cn } from '@/lib/utils'

export interface StockRow { id: string; name: string; sku: string | null; barcode: string | null; qty: number }
export interface DispatchRow {
  id: string
  number: number
  store: string
  client: string
  invoice: string | null
  note: string | null
  units: number
  who: string | null
  at: string
  cancelledAt: string | null
  cancelReason: string | null
  lines: { name: string; qty: number; price: number | null }[]
}

const dateTime = (iso: string) => new Date(iso).toLocaleString('bg-BG', {
  timeZone: 'Europe/Sofia', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
})

const toInt = (s: string | undefined) => {
  const n = Number((s ?? '').trim())
  return Number.isInteger(n) && n > 0 ? n : 0
}
const toPrice = (s: string | undefined): number | null => {
  const t = (s ?? '').trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

export function ClientDispatchClient({ places, storeId, stock, dispatches, clients, ready }: {
  places: { id: string; name: string; external: boolean }[]
  storeId: string | null
  stock: StockRow[]
  dispatches: DispatchRow[]
  clients: string[]
  ready: boolean
}) {
  const router = useRouter()
  const [client, setClient] = useState('')
  const [invoice, setInvoice] = useState('')
  const [note, setNote] = useState('')
  const [search, setSearch] = useState('')
  const [qty, setQty] = useState<Record<string, string>>({})
  const [price, setPrice] = useState<Record<string, string>>({})
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const store = places.find(p => p.id === storeId) ?? null
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return stock
    return stock.filter(s => s.name.toLowerCase().includes(q) || (s.sku ?? '').toLowerCase().includes(q) || (s.barcode ?? '') === q)
  }, [stock, search])

  const picked = stock.filter(s => toInt(qty[s.id]) > 0)
  const over = picked.filter(s => toInt(qty[s.id]) > s.qty)
  const units = picked.reduce((a, s) => a + toInt(qty[s.id]), 0)
  const canSend = ready && !!store && client.trim().length > 0 && picked.length > 0 && over.length === 0

  async function send() {
    if (!store || !canSend) return
    setBusy(true)
    setError(null)
    try {
      const r = await postJson<{ number: number; units: number }>('/api/client-dispatches', {
        store_id: store.id,
        client_name: client.trim(),
        invoice_ref: invoice.trim() || null,
        note: note.trim() || null,
        lines: picked.map(s => ({ product_id: s.id, qty: toInt(qty[s.id]), unit_price: toPrice(price[s.id]) })),
      }, 'Изписването не мина')
      setDone(`Изписване ${formatDispatchNumber(r.number)}: ${r.units} бр. от ${store.name} към ${client.trim()}.`)
      setQty({}); setPrice({}); setClient(''); setInvoice(''); setNote(''); setConfirming(false)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Изписването не мина')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {!ready && (
        <Note tone="warn">Изписването ще тръгне, след като базата се обнови (SQL 20261226_client_dispatch).</Note>
      )}

      {places.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {places.map(p => (
            <Link key={p.id} href={`/deliveries/client-dispatch?store=${p.id}`}
              className={cn('rounded-full border px-3 py-1 text-sm', p.id === storeId ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-muted')}>
              {p.name}{p.external ? ' · външен склад' : ''}
            </Link>
          ))}
        </div>
      )}

      {done && <Note tone="success">{done}</Note>}

      {store && (
        <section className="space-y-4 rounded-lg border p-4">
          <SectionTitle>Ново изписване от {store.name}</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Клиент</span>
              <Input value={client} onChange={e => setClient(e.target.value)} list="dispatch-clients" maxLength={200} placeholder="Фирма или име" />
              <datalist id="dispatch-clients">{clients.map(c => <option key={c} value={c} />)}</datalist>
            </label>
            <label className="space-y-1 text-sm">
              <span className="font-medium">Фактура № <span className="font-normal text-muted-foreground">(ако има)</span></span>
              <Input value={invoice} onChange={e => setInvoice(e.target.value)} maxLength={100} />
            </label>
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Бележка <span className="font-normal text-muted-foreground">(ако трябва)</span></span>
            <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={1000} rows={2} />
          </label>

          <div className="space-y-2">
            <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Търси продукт, код или баркод" />
            {stock.length === 0 ? (
              <Empty>В {store.name} няма стока за изписване.</Empty>
            ) : (
              <div className="max-h-[28rem] divide-y overflow-y-auto rounded-md border">
                {shown.map(s => {
                  const n = toInt(qty[s.id])
                  return (
                    <div key={s.id} className={cn('grid grid-cols-1 gap-2 p-2 sm:grid-cols-[1fr_auto_auto] sm:items-center', n > 0 && 'bg-primary/5')}>
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-sm font-medium">{s.name}</p>
                        <Meta>{s.sku ? `${s.sku} · ` : ''}налични {s.qty} бр.</Meta>
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <span className="text-muted-foreground">бр.</span>
                        <Input className={cn('w-20', n > s.qty && 'border-destructive')} inputMode="numeric"
                          value={qty[s.id] ?? ''} onChange={e => setQty(q => ({ ...q, [s.id]: e.target.value }))} />
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <span className="text-muted-foreground">цена</span>
                        <Input className="w-24" inputMode="decimal" placeholder="—"
                          value={price[s.id] ?? ''} onChange={e => setPrice(p => ({ ...p, [s.id]: e.target.value }))} />
                      </label>
                    </div>
                  )
                })}
                {shown.length === 0 && <p className="p-3 text-sm text-muted-foreground">Няма такъв продукт в {store.name}.</p>}
              </div>
            )}
            <Hint small>Цената е по желание: за справка колко е по фактурата. Бройките излизат от склада, не са продажба на касата.</Hint>
          </div>

          {over.length > 0 && (
            <Note tone="danger">
              {over.map(s => `„${s.name}“: налични ${s.qty}, а се изписват ${toInt(qty[s.id])}`).join('; ')}.
            </Note>
          )}
          {error && <Note tone="danger">{error}</Note>}

          {!confirming ? (
            <Button disabled={!canSend} onClick={() => { setConfirming(true); setDone(null) }}>
              Изпиши {units > 0 ? `${units} бр.` : ''}
            </Button>
          ) : (
            <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
              <p className="font-medium">Изписвате от {store.name} към {client.trim()}:</p>
              <ul className="list-disc pl-5">
                {picked.map(s => <li key={s.id}>{s.name}: {toInt(qty[s.id])} бр.</li>)}
              </ul>
              <p>Общо {units} бр. Бройките излизат от {store.name} веднага.</p>
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={send}>{busy ? 'Изписва се…' : 'Да, изпиши'}</Button>
                <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Назад</Button>
              </div>
            </div>
          )}
        </section>
      )}

      <section className="space-y-3">
        <SectionTitle count={dispatches.length}>Изписвания</SectionTitle>
        {dispatches.length === 0 ? <Empty>Още няма изписвания към клиенти.</Empty> : (
          <div className="space-y-2">
            {dispatches.map(d => <DispatchCard key={d.id} d={d} />)}
          </div>
        )}
      </section>
    </div>
  )
}

function DispatchCard({ d }: { d: DispatchRow }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const value = d.lines.reduce((a, l) => a + (l.price == null ? 0 : l.price * l.qty), 0)

  async function cancel() {
    setBusy(true)
    setError(null)
    try {
      await postJson(`/api/client-dispatches/${d.id}/cancel`, { reason: reason.trim() }, 'Отмяната не мина')
      setCancelling(false)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Отмяната не мина')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('rounded-lg border p-3 text-sm', d.cancelledAt && 'opacity-70')}>
      <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={() => setOpen(o => !o)}>
        <span className="font-mono font-medium">{formatDispatchNumber(d.number)}</span>
        <span className="font-medium">{d.client}</span>
        <span className="text-muted-foreground">от {d.store}</span>
        <span>{d.units} бр.</span>
        {value > 0 && <span className="text-muted-foreground">{value.toFixed(2)} €</span>}
        {d.cancelledAt && <Badge variant="outline">Отменено</Badge>}
        <span className="ml-auto text-muted-foreground">{dateTime(d.at)}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-2 border-t pt-3">
          <ul className="space-y-1">
            {d.lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-2">
                <span className="min-w-0">{l.name}</span>
                <span className="shrink-0">{l.qty} бр.{l.price != null ? ` × ${l.price.toFixed(2)} €` : ''}</span>
              </li>
            ))}
          </ul>
          <Meta>
            {d.invoice ? `Фактура ${d.invoice} · ` : ''}{d.who ? `Изписа ${d.who}` : ''}
          </Meta>
          {d.note && <p className="whitespace-pre-wrap text-muted-foreground">{d.note}</p>}
          {d.cancelledAt ? (
            <Meta>Отменено на {dateTime(d.cancelledAt)}{d.cancelReason ? `: ${d.cancelReason}` : ''}. Бройките са върнати.</Meta>
          ) : !cancelling ? (
            <Button size="sm" variant="outline" onClick={() => setCancelling(true)}>Отмени изписването</Button>
          ) : (
            <div className="space-y-2">
              <Input value={reason} onChange={e => setReason(e.target.value)} maxLength={500} placeholder="Защо се отменя" />
              {error && <Note tone="danger" small>{error}</Note>}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="destructive" disabled={busy || !reason.trim()} onClick={cancel}>
                  {busy ? 'Отменя се…' : `Върни ${d.units} бр. в ${d.store}`}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setCancelling(false)}>Назад</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
