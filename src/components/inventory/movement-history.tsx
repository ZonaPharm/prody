'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Empty, Meta, Note } from '@/components/ui/text'
import { sofiaDate, sofiaTime } from '@/lib/date-utils'
import {
  filterHistory,
  HISTORY_KIND_LABEL,
  type HistoryEntry,
  type HistoryKind,
} from '@/lib/products/history'
import type { ProductHistoryResponse } from '@/lib/products/history-load'
import { FixMovementDialog } from './fix-movement-dialog'

const PAGE = 50
const ALL = 'all'

const KIND_TONE: Record<HistoryKind, string> = {
  sale: 'bg-red-50 text-red-800 border-red-200',
  void: 'bg-violet-50 text-violet-800 border-violet-200',
  delivery: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  restock: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  shipment: 'bg-blue-50 text-blue-800 border-blue-200',
  transfer: 'bg-sky-50 text-sky-800 border-sky-200',
  correction: 'bg-amber-50 text-amber-900 border-amber-200',
  delivery_cancel: 'bg-slate-100 text-slate-700 border-slate-200',
  fix: 'bg-orange-50 text-orange-900 border-orange-200',
  other: 'bg-slate-100 text-slate-700 border-slate-200',
}

const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0')

/**
 * „История“: every change of this product's stock, newest first, with when,
 * who, where, what and how many were left there after it. Sales are in too,
 * also the ones from before 30.08.2026 (src/lib/products/history.ts).
 */
export function MovementHistory({ productId, refreshKey, onChanged }: {
  productId: string
  refreshKey: number
  /** After a fix: the stock above and this list load again. */
  onChanged?: () => void
}) {
  const [data, setData] = useState<ProductHistoryResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [storeId, setStoreId] = useState(ALL)
  const [kind, setKind] = useState<HistoryKind | typeof ALL>(ALL)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [shown, setShown] = useState(PAGE)
  const router = useRouter()
  const [fixing, setFixing] = useState<{ entry: HistoryEntry; where: string } | null>(null)
  // A new filter starts again from the first page.
  const refilter = <T,>(set: (v: T) => void) => (v: T) => { set(v); setShown(PAGE) }

  useEffect(() => {
    let live = true
    fetch(`/api/products/${productId}/history`)
      .then(async r => {
        const body = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(body.error || 'Историята не се зареди. Опитайте пак.')
        return body as ProductHistoryResponse
      })
      .then(d => { if (live) { setData(d); setError(null) } })
      .catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [productId, refreshKey])

  const storeName = useMemo(() => {
    const names = new Map((data?.stores ?? []).map(s => [s.id, s.name]))
    return (id: string | null) => (id ? names.get(id) ?? '?' : '—')
  }, [data])

  const list = useMemo(
    () => filterHistory(data?.entries ?? [], {
      storeId: storeId === ALL ? undefined : storeId,
      kind: kind === ALL ? undefined : kind,
      from: from || undefined,
      to: to || undefined,
    }),
    [data, storeId, kind, from, to],
  )

  // The stores and kinds this product has, for the filters.
  const storesInHistory = useMemo(() => {
    const ids = new Set((data?.entries ?? []).flatMap(e => e.changes.map(c => c.storeId)))
    return (data?.stores ?? []).filter(s => ids.has(s.id))
  }, [data])
  const kindsInHistory = useMemo(() => {
    const kinds = new Set((data?.entries ?? []).map(e => e.kind))
    return (Object.keys(HISTORY_KIND_LABEL) as HistoryKind[]).filter(k => kinds.has(k))
  }, [data])

  if (error) return <Note tone="danger">{error}</Note>
  if (!data) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    )
  }
  if (data.entries.length === 0) return <Empty>Няма движения.</Empty>

  const filtered = storeId !== ALL || kind !== ALL || from || to

  return (
    <div className="space-y-3">
      {data.gaps.length > 0 ? (
        <Note tone="warn">
          <p className="font-medium">Историята не обяснява цялата наличност:</p>
          <ul className="mt-1 list-disc pl-5">
            {data.gaps.map(g => (
              <li key={g.storeId}>
                {storeName(g.storeId)}: по историята {g.history} бр., на склад {g.actual} бр.
                {' '}({signed(g.actual - g.history)} бр. без запис)
              </li>
            ))}
          </ul>
          <p className="mt-1">Пребройте стоката в обекта и запишете резултата при ревизия.</p>
        </Note>
      ) : (
        <Meta>Историята обяснява наличността във всички обекти до бройка.</Meta>
      )}

      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        <Select value={storeId} onValueChange={refilter(setStoreId)}>
          <SelectTrigger className="h-9 sm:w-40" aria-label="Обект"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Всички обекти</SelectItem>
            {storesInHistory.map(s => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={kind} onValueChange={refilter((v: string) => setKind(v as HistoryKind | typeof ALL))}>
          <SelectTrigger className="h-9 sm:w-44" aria-label="Вид"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Всички видове</SelectItem>
            {kindsInHistory.map(k => <SelectItem key={k} value={k}>{HISTORY_KIND_LABEL[k]}</SelectItem>)}
          </SelectContent>
        </Select>
        <DateField value={from} onChange={refilter(setFrom)} allowEmpty aria-label="От дата" className="sm:w-40" />
        <DateField value={to} onChange={refilter(setTo)} allowEmpty min={from || undefined} aria-label="До дата" className="sm:w-40" />
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            className="col-span-2 justify-self-start sm:col-span-1"
            onClick={() => { setStoreId(ALL); setKind(ALL); setFrom(''); setTo(''); setShown(PAGE) }}
          >
            Изчисти
          </Button>
        )}
      </div>

      <Meta>{list.length === data.entries.length ? `${list.length} реда` : `${list.length} от ${data.entries.length} реда`}</Meta>

      {list.length === 0 ? (
        <Empty>Няма движения за избраното.</Empty>
      ) : (
        <ul className="divide-y rounded-md border">
          {list.slice(0, shown).map(e => (
            <HistoryRow
              key={e.key}
              entry={e}
              storeName={storeName}
              focusStore={storeId === ALL ? null : storeId}
              onFix={where => setFixing({ entry: e, where })}
            />
          ))}
        </ul>
      )}

      {list.length > shown && (
        <Button variant="outline" className="w-full" onClick={() => setShown(s => s + PAGE)}>
          Покажи още {Math.min(PAGE, list.length - shown)}
        </Button>
      )}

      {fixing && (
        <FixMovementDialog
          productId={productId}
          entry={fixing.entry}
          where={fixing.where}
          stockNow={data.stockNow}
          storeName={storeName}
          onClose={() => setFixing(null)}
          onFixed={() => { setFixing(null); onChanged?.(); router.refresh() }}
        />
      )}
    </div>
  )
}

function HistoryRow({ entry: e, storeName, focusStore, onFix }: {
  entry: HistoryEntry
  storeName: (id: string | null) => string
  focusStore: string | null
  onFix: (where: string) => void
}) {
  const isMove = e.fromStoreId != null || e.toStoreId != null
  const where = isMove ? `${storeName(e.fromStoreId)} → ${storeName(e.toStoreId)}` : storeName(e.changes[0]?.storeId ?? null)
  // How many moved: for a transfer the units that arrived, otherwise the change.
  const qty = isMove
    ? (e.changes.find(c => c.storeId === e.toStoreId)?.qty ?? -(e.changes.find(c => c.storeId === e.fromStoreId)?.qty ?? 0))
    : e.changes.reduce((s, c) => s + c.qty, 0)
  const qtyTone = isMove ? 'text-slate-800' : qty > 0 ? 'text-emerald-700' : qty < 0 ? 'text-red-700' : 'text-slate-500'
  const after = e.changes.filter(c => !focusStore || c.storeId === focusStore)

  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-3 py-2.5 text-sm md:grid-cols-[7rem_minmax(0,1.4fr)_minmax(0,1fr)_3.5rem_minmax(0,1fr)] md:items-start">
      {/* Phone: date and count on top, then what, who and where. Wider: one row of five columns. */}
      <div className="col-start-1 row-start-1 flex items-center gap-2 md:col-start-auto md:row-start-auto md:block">
        <span className="tabular-nums text-slate-700">{sofiaDate(e.at)}</span>
        <Meta as="span" className="tabular-nums md:block">{sofiaTime(e.at)}</Meta>
      </div>

      <div className="col-span-2 min-w-0 md:col-span-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={`rounded border px-1.5 py-0.5 text-xs font-medium ${KIND_TONE[e.kind]}`}>
            {e.href ? <Link href={e.href} className="hover:underline">{e.title}</Link> : e.title}
          </span>
          {e.person && <span className="text-slate-700">{e.person}</span>}
        </div>
        {e.detail && <Meta className="mt-0.5 break-words">{e.detail}</Meta>}
        {e.fixes.map((f, i) => (
          <p key={i} className="mt-0.5 break-words text-xs text-orange-800">
            Поправено: {f.person ?? '?'}, {sofiaDate(f.at)} {sofiaTime(f.at)}: {f.oldQty} → {f.newQty}
            {f.newQty === 0 && e.fixable?.kind !== 'correction' ? ' (отменено)' : ''} · {f.reason}
          </p>
        ))}
        {e.fixable && (
          <button
            type="button"
            onClick={() => onFix(where)}
            className="mt-1 text-xs font-medium text-sky-700 hover:underline"
          >
            Поправи
          </button>
        )}
        <p className="mt-0.5 text-slate-600 md:hidden">{where}</p>
      </div>

      <p className="hidden min-w-0 text-slate-600 md:block">{where}</p>

      <p className={`col-start-2 row-start-1 text-right font-semibold tabular-nums md:col-start-auto md:row-start-auto ${qtyTone}`}>
        {isMove ? qty : signed(qty)}
      </p>

      <Meta as="div" className="col-span-2 flex flex-wrap gap-x-3 md:col-span-1 md:block md:text-right">
        {after.map(c => (
          <span key={c.storeId} className="block">
            {isMove || !focusStore ? `${storeName(c.storeId)}: ` : ''}остават {c.after}
          </span>
        ))}
      </Meta>
    </li>
  )
}
