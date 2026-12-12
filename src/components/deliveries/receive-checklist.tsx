'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { LABEL_KIND_LABEL, type LabelKind } from '@/lib/label-kind'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertTriangle, ArrowLeft, Loader2, PenLine, Search } from 'lucide-react'
import { formatDeliveryNumber, formatQtyWithPacks } from '@/lib/deliveries/format'
import {
  PROBLEM_LABEL,
  buildReceiveBody,
  problemError,
  problemNeedsQty,
  receiveSummary,
  type ReceiveProblem,
  type ReceiveRowState,
} from '@/lib/deliveries/receive'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { ProductThumb } from './product-picker'
import { RowTick, ScanCount, ScanFlash } from './checklist-ui'
import { ScanBar, ScanNoticeBanner } from '@/components/scan/scan-ui'
import { useCountScan } from '@/components/scan/use-count-scan'
import { countProgress, type CountRow } from '@/lib/barcodes/count'
import { Hint, Meta, Note, PageHeader } from '@/components/ui/text'
import { afterStep } from '@/components/next-step/next-step'

export type ReceiveRowView = {
  item_id: string
  product_name: string
  product_sku: string | null
  barcode?: string | null
  internal_barcode?: string | null
  image: string | null
  supplier_name: string | null
  doc_number: string | null
  pack_size: number
  quantity: number
  received_qty: number
  remaining: number
  needs_label: boolean
  label_kind?: LabelKind
}

const KINDS: ReceiveProblem['kind'][] = ['partial', 'short', 'damaged', 'wrong_product', 'missing', 'other']

/**
 * "Получаване": the parcel against the invoice lines. Tick a row when all that
 * is still expected arrived; "Не е наред" when not, and only there type how
 * many. Unticked rows stay open for the next parcel. "Подписвам" sends it all
 * in one go, signed by the account.
 */
export function ReceiveChecklist({ deliveryId, number, rows, userName }: {
  deliveryId: string
  number: number | null
  rows: ReceiveRowView[]
  userName: string
}) {
  const router = useRouter()
  const [state, setState] = useState<Record<string, ReceiveRowState>>({})
  const [filter, setFilter] = useState('')
  const [doc, setDoc] = useState('')
  const [problemFor, setProblemFor] = useState<{ row: ReceiveRowView; initialQty?: number } | null>(null)
  const [signing, setSigning] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const docs = useMemo(() => [...new Set(rows.map(r => r.doc_number).filter((d): d is string => !!d))], [rows])
  const shown = rows.filter(r => {
    if (doc && r.doc_number !== doc) return false
    const q = filter.trim().toLowerCase()
    if (!q) return true
    return r.product_name.toLowerCase().includes(q) || (r.product_sku ?? '').toLowerCase().includes(q)
  })

  const body = buildReceiveBody(rows, state)
  const touched = body.lines.length + body.signals.length > 0

  function setRow(id: string, patch: Partial<ReceiveRowState>) {
    setState(prev => {
      const cur = prev[id] ?? { checked: false, problem: null }
      return { ...prev, [id]: { ...cur, ...patch } }
    })
  }

  const scanRows: CountRow[] = useMemo(() => rows.map(r => ({
    id: r.item_id,
    name: r.product_name,
    expected: r.remaining,
    codes: { barcode: r.barcode, internal_barcode: r.internal_barcode },
    ticked: !!state[r.item_id]?.checked && !state[r.item_id]?.problem,
  })), [rows, state])
  const scan = useCountScan({
    rows: scanRows,
    listName: 'тази доставка',
    onComplete: useCallback((id: string) => setState(prev => prev[id]?.problem ? prev : { ...prev, [id]: { checked: true, problem: null } }), []),
    onIncomplete: useCallback((id: string) => setState(prev => prev[id] ? { ...prev, [id]: { ...prev[id], checked: false } } : prev), []),
    enabled: !signing && !confirmOpen,
  })

  function tickShown(on: boolean) {
    setState(prev => {
      const next = { ...prev }
      for (const r of shown) {
        const cur = next[r.item_id] ?? { checked: false, problem: null }
        if (!cur.problem) next[r.item_id] = { ...cur, checked: on }
      }
      return next
    })
  }

  async function sign() {
    setSigning(true)
    setError('')
    try {
      const res = await fetch(`/api/deliveries/${deliveryId}/receive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Приемането не мина')
      afterStep('delivery-saved', { id: deliveryId })
      router.push(`/deliveries/${deliveryId}`)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setSigning(false)
      setConfirmOpen(false)
    }
  }

  return (
    <div className="space-y-4 max-w-5xl pb-28">
      <PageHeader
        back={<Button asChild variant="ghost" size="icon"><Link href={`/deliveries/${deliveryId}`} aria-label="Назад"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        title={<>Получаване · {formatDeliveryNumber(number)}</>}
        intro="Какво дойде от доставчика."
      />
      <Hint>Отметнете какво дойде. Неотметнатото остава да се чака. Число се пише само при „Не е наред“.</Hint>

      {rows.length === 0 ? (
        <Note tone="success">Всичко по доставката вече е получено.</Note>
      ) : (
        <>
          <ScanNoticeBanner notice={scan.notice} onClose={scan.clearNotice} />
          <ScanBar
            onScan={scan.handleScan}
            notice={scan.notice}
            onCloseNotice={scan.clearNotice}
            progress={countProgress(scanRows, scan.counts)}
            hint="Сканирайте всяка дошла бройка. Редът се отметва сам, когато са всички."
          />
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Търсене в реда" className="pl-8 bg-white" />
            </div>
            {docs.length > 1 && (
              <select className="h-10 rounded-md border border-input bg-white px-2 text-sm" value={doc} onChange={e => setDoc(e.target.value)} aria-label="Фактура">
                <option value="">Всички фактури</option>
                {docs.map(d => <option key={d} value={d}>Ф-ра {d}</option>)}
              </select>
            )}
            <Button variant="outline" onClick={() => tickShown(false)}>Махни отметките</Button>
          </div>

          <ul className="rounded-lg border bg-white divide-y">
            {shown.map(r => {
              const s = state[r.item_id]
              const problem = s?.problem ?? null
              const checked = !!s?.checked && !problem
              return (
                <li key={r.item_id} className={cn('relative flex flex-col gap-3 px-3 py-3 md:flex-row md:items-center scroll-mt-28', checked && 'bg-emerald-50/60', problem && 'bg-red-50/60')} data-testid="receive-row" data-scan-row={r.item_id}>
                  <ScanFlash at={scan.flash?.id === r.item_id ? scan.flash.at : undefined} />
                  <div className="flex flex-1 min-w-0 gap-3">
                  <ProductThumb src={r.image} size={40} />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium leading-tight">{r.product_name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.supplier_name ?? '—'}{r.doc_number ? ` · ф-ра ${r.doc_number}` : ''}{!r.needs_label ? ` · ${LABEL_KIND_LABEL[r.label_kind ?? 'none'].toLowerCase()}, без етикетиране` : ''}
                    </div>
                    <div className="text-sm">
                      Очакват се <span className="font-semibold">{formatQtyWithPacks(r.remaining, r.pack_size)}</span>
                      {r.received_qty > 0 && <span className="text-xs text-muted-foreground"> (от {r.quantity}, вече получени {r.received_qty})</span>}
                    </div>
                    {problem && (
                      <div className="mt-1 text-sm text-red-800">
                        {PROBLEM_LABEL[problem.kind]}
                        {problemNeedsQty(problem.kind) && `: дошли ${(problem as { qty: number }).qty} бр.`}
                        {problem.note ? ` · „${problem.note}“` : ''}
                        {problem.kind === 'partial' && <span className="text-xs text-slate-600"> (без сигнал)</span>}
                      </div>
                    )}
                    <ScanCount
                      count={scan.counts[r.item_id] ?? 0}
                      expected={r.remaining}
                      shortText="Дошли са само"
                      onUndo={() => scan.undo(r.item_id)}
                      onShort={problem ? undefined : () => setProblemFor({ row: r, initialQty: scan.counts[r.item_id] ?? 0 })}
                    />
                  </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 md:justify-end">
                    <RowTick state={s} text="Получено" blockedText={problem?.kind === 'partial' ? 'Дошла е само част' : 'Не е наред'} label={`Получено: ${r.product_name}`} onChange={on => { setRow(r.item_id, { checked: on }); if (!on) scan.resetRow(r.item_id) }} />
                    {problem ? (
                      <Button variant="ghost" size="sm" onClick={() => setRow(r.item_id, { problem: null })}>Отмени</Button>
                    ) : (
                      <Button variant="outline" size="sm" className="text-red-700 border-red-200" onClick={() => setProblemFor({ row: r })}>
                        <AlertTriangle className="mr-1 h-4 w-4" />Не е наред
                      </Button>
                    )}
                  </div>
                </li>
              )
            })}
            {shown.length === 0 && <li className="p-4 text-sm text-muted-foreground">Нищо не отговаря на търсенето.</li>}
          </ul>
        </>
      )}

      <div className="fixed bottom-[var(--bottom-nav-h)] left-0 right-0 lg:left-56 border-t bg-white/95 backdrop-blur px-4 py-3 z-20">
        <div className="max-w-5xl flex flex-wrap items-center gap-3">
          <div className="text-sm">
            <div className="font-medium">{userName} · {sofiaDateTime(now)}</div>
            <div className="text-muted-foreground">{touched ? receiveSummary(body) : 'Нищо не е отметнато'}</div>
          </div>
          {error && <span className="text-sm text-red-600">{error}</span>}
          <Button className="ml-auto" disabled={!touched || signing} onClick={() => setConfirmOpen(true)}>
            <PenLine className="mr-2 h-4 w-4" />Подписвам
          </Button>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Подпис</DialogTitle></DialogHeader>
          <p className="text-sm">С подписа си казвате: „Получих това от доставчика.“</p>
          <Meta>{userName} · {sofiaDateTime(now)} · {receiveSummary(body)}</Meta>
          {body.lines.length > 0 && <Note>Получените бройки влизат в Офис сега.</Note>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirmOpen(false)}>Назад</Button>
            <Button onClick={sign} disabled={signing}>{signing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Подписвам</Button>
          </div>
        </DialogContent>
      </Dialog>

      {problemFor && (
        <ProblemDialog
          row={problemFor.row}
          initialQty={problemFor.initialQty}
          onClose={() => setProblemFor(null)}
          onSave={p => { setRow(problemFor.row.item_id, { problem: p, checked: false }); setProblemFor(null) }}
        />
      )}
    </div>
  )
}

function ProblemDialog({ row, initialQty, onClose, onSave }: {
  row: ReceiveRowView
  /** From the scans: "Дошли са само N" opens as „Частично“ with N filled in. */
  initialQty?: number
  onClose: () => void
  onSave: (p: ReceiveProblem) => void
}) {
  const [kind, setKind] = useState<ReceiveProblem['kind'] | null>(initialQty != null ? 'partial' : null)
  const [qty, setQty] = useState(initialQty != null ? String(initialQty) : '')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  function save() {
    if (!kind) return setError('Изберете какво не е наред')
    const n = qty.trim() === '' ? NaN : Number(qty)
    const p = (problemNeedsQty(kind) ? { kind, qty: n, note: note.trim() || undefined } : { kind, note: note.trim() || undefined }) as ReceiveProblem
    const err = problemError(p, row.remaining)
    if (err) return setError(err)
    onSave(p)
  }

  const qtyLabel = kind === 'damaged' ? 'Колко са здрави (влизат в Офис)' : 'Колко дойдоха'

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Не е наред: {row.product_name}</DialogTitle></DialogHeader>
        <p className="text-sm text-slate-700">Очакват се {formatQtyWithPacks(row.remaining, row.pack_size)}.</p>
        <div className="grid grid-cols-2 gap-2">
          {KINDS.map(k => (
            <button key={k} type="button" onClick={() => { setKind(k); setError('') }}
              className={cn('rounded-md border px-3 py-2 text-sm text-left', kind === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-slate-50')}>
              {PROBLEM_LABEL[k]}
            </button>
          ))}
        </div>
        {kind && problemNeedsQty(kind) && (
          <label className="block text-sm space-y-1">
            <span>{qtyLabel}</span>
            <Input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/[^0-9]/g, ''))} autoFocus aria-label={qtyLabel} />
          </label>
        )}
        {kind && (
          <label className="block text-sm space-y-1">
            <span>Бележка{kind === 'other' ? '' : ' (по избор)'}</span>
            <Input value={note} onChange={e => setNote(e.target.value)} aria-label="Бележка" />
          </label>
        )}
        {kind === 'partial' && (
          <Note small>Останалото остава „очаква се“ за следващия колет. Не се праща сигнал.</Note>
        )}
        {kind && kind !== 'partial' && (
          <Note small tone="warn">Админите получават сигнал. Доставката не става „Завършена“, докато не го решат.</Note>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Отказ</Button>
          <Button onClick={save}>Готово</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
