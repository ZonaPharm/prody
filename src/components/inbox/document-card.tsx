'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, ArrowDownToLine, ArrowUpFromLine, ArrowLeftRight, ExternalLink, FileText, Image as ImageIcon, Loader2, OctagonAlert, PackageCheck, RotateCcw, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { SupplierSelect, type SupplierOption } from '@/components/deliveries/supplier-select'
import { ProductPicker } from '@/components/deliveries/product-picker'
import { NewProductDialog } from '@/components/deliveries/new-product-dialog'
import { formatDeliveryNumber } from '@/lib/deliveries/format'
import { formatOrderNumber } from '@/lib/supplier-orders/format'
import { sofiaDate } from '@/lib/date-utils'
import { isSureMatch, DOC_KINDS, DELIVERY_KINDS, DOC_KIND_LABEL, type Check as DocCheck, type DocKind, type MatchedLine, type StoredResult } from '@/lib/inbox/types'
import { lineNet } from '@/lib/inbox/checks'
import { DocumentViewer, type ViewerTab } from '@/components/inbox/document-viewer'
import { DispatchForm } from '@/components/inbox/dispatch-form'
import { DIRECTION_LABEL, documentAction, type Direction } from '@/lib/inbox/direction'
import { deliverySummary, doneSummary } from '@/lib/inbox/summary'
import { paymentState } from '@/lib/inbox/payment'
import { sofiaToday } from '@/lib/date-utils'
import { showNextStep } from '@/components/next-step/next-step'
import { afterInboxDelivery, afterInboxPaid } from '@/lib/next-step/build'

type Order = { id: string; number: number; status: string; created_at: string; delivery_id: string | null; supplier_id: string }
type Line = {
  index: number
  include: boolean
  product: { id: string; name: string } | null
  match: MatchedLine['match']
  candidates: { id: string; name: string }[]
  quantity: string
  unit_cost: string
  ordered: number | null
  last_cost: number | null
  picking: boolean
  /** Sure enough to go in without a look (99%): learnt before, exact barcode, or picked by a person. */
  sure: boolean
}

const MATCH_LABEL: Record<MatchedLine['match'], string> = {
  link: 'запомнен',
  barcode: 'по баркод',
  order: 'от поръчката',
  name: 'предположение по име',
  none: '',
}

const money = (n: number | null | undefined) => (n == null ? '—' : n.toFixed(2).replace('.', ','))

function linesFrom(r: StoredResult): Line[] {
  return r.doc.lines.map((l, i) => {
    const m = r.match.lines.find(x => x.index === i)
    const qty = l.quantity != null && Number.isInteger(l.quantity) ? l.quantity : l.quantity != null ? Math.round(l.quantity) : null
    return {
      index: i,
      include: true,
      product: m?.product_id ? { id: m.product_id, name: m.product_name ?? '' } : null,
      match: m?.match ?? 'none',
      candidates: m?.candidates ?? [],
      quantity: qty != null ? String(qty) : '',
      unit_cost: m?.unit_cost != null ? String(m.unit_cost) : '',
      ordered: m?.ordered_qty ?? null,
      last_cost: m?.last_cost ?? null,
      picking: false,
      sure: isSureMatch(m?.match ?? 'none'),
    }
  })
}

function CheckRow({ c }: { c: DocCheck }) {
  const Icon = c.level === 'ok' ? CheckCircle2 : c.level === 'warn' ? AlertTriangle : OctagonAlert
  return (
    <li className={cn('flex items-start gap-2 text-sm', c.level === 'ok' ? 'text-emerald-800' : c.level === 'warn' ? 'text-amber-900' : 'text-red-800')}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />{c.text}
    </li>
  )
}

export function DocumentCard({ doc, ceo = false, suppliers: initialSuppliers, orders, delivery, senderEmail, senderKnown, hints, categories }: {
  doc: any
  /** Only the CEO sees and sets whether it is paid. */
  ceo?: boolean
  suppliers: SupplierOption[]
  orders: Order[]
  delivery: { id: string; number: number | null; status: string } | null
  senderEmail: string | null
  senderKnown: boolean
  hints: Record<string, string>
  categories: { id: string; name: string }[]
}) {
  const router = useRouter()
  const [result, setResult] = useState<StoredResult | null>(doc.result ?? null)
  const [suppliers, setSuppliers] = useState(initialSuppliers)
  const [supplierId, setSupplierId] = useState<string | null>(doc.result?.match?.supplier?.id ?? null)
  const [orderId, setOrderId] = useState<string | null>(doc.result?.match?.order?.id ?? null)
  const [lines, setLines] = useState<Line[]>(() => (doc.result ? linesFrom(doc.result) : []))
  const [docNumber, setDocNumber] = useState<string>(doc.result?.doc?.number ?? '')
  const [remember, setRemember] = useState(!senderKnown && !!senderEmail)
  const [hint, setHint] = useState('')
  const [hintSaved, setHintSaved] = useState('')
  const [busy, setBusy] = useState<string>('')
  const [error, setError] = useState('')
  const [paidAt, setPaidAt] = useState<string | null>(doc.paid_at ?? null)
  // Side-by-side view: what is pointed at on the right is marked in the document on the left.
  const [terms, setTerms] = useState<string[]>([])
  const canShowFile = !!doc.storage_path && (doc.file_kind === 'pdf' || doc.file_kind === 'image')
  const [viewTab, setViewTab] = useState<ViewerTab>(canShowFile ? 'file' : 'text')
  const [pane, setPane] = useState<'read' | 'doc'>('read')

  // The server re-read the document (refresh): take the new result.
  useEffect(() => {
    setResult(doc.result ?? null)
    if (doc.result) {
      setLines(linesFrom(doc.result))
      setSupplierId(doc.result.match?.supplier?.id ?? null)
      setOrderId(doc.result.match?.order?.id ?? null)
      setDocNumber(doc.result.doc?.number ?? '')
    }
  }, [doc.result, doc.status])

  useEffect(() => {
    if (!supplierId) { setHint(''); setHintSaved(''); return }
    if (supplierId in hints) { setHint(hints[supplierId]); setHintSaved(hints[supplierId]); return }
    let alive = true
    fetch(`/api/inbox/hints?supplier_id=${supplierId}`).then(r => r.json()).then(d => { if (alive) { setHint(d.hint ?? ''); setHintSaved(d.hint ?? '') } }).catch(() => {})
    return () => { alive = false }
  }, [supplierId, hints])

  const supplierOrders = useMemo(() => orders.filter(o => o.supplier_id === supplierId), [orders, supplierId])
  const supplierName = suppliers.find(s => s.id === supplierId)?.name ?? null

  async function post(url: string, body: unknown, label: string): Promise<any | null> {
    setBusy(label); setError('')
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Не стана')
      return data
    } catch (e: any) {
      setError(e.message)
      return null
    } finally {
      setBusy('')
    }
  }

  async function rematch(nextSupplier: string | null, nextOrder: string | null) {
    setSupplierId(nextSupplier); setOrderId(nextOrder)
    const data = await post(`/api/inbox/documents/${doc.id}`, { action: 'match', supplier_id: nextSupplier, order_id: nextOrder }, 'match')
    if (data?.result) {
      setResult(data.result)
      setLines(linesFrom(data.result))
      setOrderId(data.result.match.order?.id ?? null)
    }
  }

  async function reread(asImage = false) {
    const data = await post(`/api/inbox/documents/${doc.id}`, { action: 'reread', as_image: asImage }, asImage ? 'image' : 'reread')
    if (data) router.refresh()
  }

  async function markDone() {
    if (await post(`/api/inbox/documents/${doc.id}`, { action: 'done' }, 'done')) router.refresh()
  }
  async function reopen() {
    if (await post(`/api/inbox/documents/${doc.id}`, { action: 'reopen' }, 'reopen')) router.refresh()
  }

  async function saveHint() {
    if (!supplierId) return
    if (await post('/api/inbox/hints', { supplier_id: supplierId, hint }, 'hint')) setHintSaved(hint)
  }

  // Documents read before 11.12 have no direction: they were all taken as deliveries.
  const dir: Direction = result?.direction?.value ?? 'in'
  const kind = (result?.doc.kind ?? 'other') as DocKind
  const action = documentAction(kind, dir)
  const isDelivery = action.delivery
  // The delivery form shows for goods we (may) receive; other documents show their lines only.
  const showForm = (dir === 'in' || dir === 'unknown') && (DELIVERY_KINDS as readonly string[]).includes(kind)
  async function setKind(value: DocKind) {
    if (value === kind) return
    const data = await post(`/api/inbox/documents/${doc.id}`, { action: 'kind', value }, 'kind')
    if (data?.result) {
      setResult(data.result)
      setLines(linesFrom(data.result))
      setSupplierId(data.result.match.supplier?.id ?? null)
      setOrderId(data.result.match.order?.id ?? null)
    }
  }
  async function setDirection(value: Exclude<Direction, 'unknown'>) {
    if (value === dir && result?.direction?.by === 'person') return
    const data = await post(`/api/inbox/documents/${doc.id}`, { action: 'direction', value }, 'direction')
    if (data?.result) {
      setResult(data.result)
      setLines(linesFrom(data.result))
      setSupplierId(data.result.match.supplier?.id ?? null)
      setOrderId(data.result.match.order?.id ?? null)
    }
  }

  const sourceText = result?.source?.text ?? null
  const hasViewer = doc.status === 'read' && !!result && (canShowFile || !!sourceText)
  const lineTerms = (d: { name: string; code: string | null; barcode: string | null }) => [d.name, d.code, d.barcode].filter((t): t is string => !!t)
  /** Points at a value: marks it in the text; a click also opens the text. */
  const pointAt = (t: (string | null | undefined)[], open = false) => {
    setTerms(t.filter((x): x is string => !!x && x.trim().length >= 2))
    if (open && sourceText) { setViewTab('text'); setPane('doc') }
  }

  const chosen = lines.filter(l => l.include)
  const problems: string[] = []
  if (!supplierId) problems.push('Изберете доставчик.')
  if (!chosen.length) problems.push('Няма отметнат ред.')
  if (chosen.some(l => !l.product)) problems.push('Всеки отметнат ред трябва да има продукт.')
  const unsure = chosen.filter(l => l.product && !l.sure).length
  if (unsure) problems.push(`${unsure === 1 ? '1 ред е намерен' : `${unsure} реда са намерени`} само по име: потвърдете с „Да, това е“ или сменете продукта.`)
  if (chosen.some(l => !/^\d+$/.test(l.quantity) || Number(l.quantity) < 1)) problems.push('Бройките са цели числа от 1 нагоре.')
  if (chosen.some(l => l.unit_cost === '' || !Number.isFinite(Number(l.unit_cost.replace(',', '.'))) || Number(l.unit_cost.replace(',', '.')) < 0)) problems.push('Попълнете цената с ДДС на всеки ред.')

  async function setPaid(value: boolean) {
    if (await post(`/api/inbox/documents/${doc.id}`, { action: 'paid', value }, 'paid')) {
      setPaidAt(value ? new Date().toISOString() : null)
      showNextStep(afterInboxPaid({ paid: value, docNumber: result?.doc.number ?? null }))
    }
  }

  const rereadButtons = (
    <>
      <Button variant="outline" onClick={() => reread(false)} disabled={!!busy}>{busy === 'reread' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}Прочети отново</Button>
      {doc.file_kind === 'pdf' && <Button variant="outline" onClick={() => reread(true)} disabled={!!busy}>{busy === 'image' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}Прочети като снимка</Button>}
    </>
  )

  async function makeDelivery() {
    if (problems.length) { setError(problems.join(' ')); return }
    const data = await post(`/api/inbox/documents/${doc.id}/delivery`, {
      supplier_id: supplierId,
      order_id: orderId,
      document_number: docNumber || null,
      remember_sender: remember,
      lines: chosen.map(l => ({ index: l.index, product_id: l.product!.id, quantity: Number(l.quantity), unit_cost: Number(l.unit_cost.replace(',', '.')) })),
    }, 'delivery')
    if (data?.delivery_id) {
      showNextStep(afterInboxDelivery({
        deliveryId: data.delivery_id, supplier: supplierName ?? 'доставчика', orderNumber: data.order_number ?? null, madeOrder: !!data.made_order,
        lines: chosen.length, units: chosen.reduce((n, l) => n + (Number(l.quantity) || 0), 0),
      }))
      router.push(`/deliveries/${data.delivery_id}`)
    }
  }

  const set = (i: number, patch: Partial<Line>) => setLines(ls => ls.map(l => (l.index === i ? { ...l, ...patch } : l)))

  const kindLabel = result ? DOC_KIND_LABEL[result.doc.kind as DocKind] : doc.file_kind === 'other' ? 'Файл' : 'Документ'
  const readBy = doc.read_by === 'xml' ? 'XML (точно, без AI)' : doc.read_by === 'ai_image' ? 'AI от снимка' : doc.read_by === 'ai_text' ? 'AI от текст' : null
  const isPdf = doc.file_kind === 'pdf'
  const total = chosen.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_cost.replace(',', '.')) || 0), 0)

  return (
    <section className="rounded-lg border bg-white p-4" data-testid="inbox-document">
      {hasViewer && (
        <div className="mb-3 inline-flex rounded-md border bg-white p-0.5 xl:hidden" role="tablist" aria-label="Изглед">
          <button type="button" role="tab" aria-selected={pane === 'read'} onClick={() => setPane('read')}
            className={cn('rounded px-3 py-1 text-sm', pane === 'read' ? 'bg-slate-900 text-white' : 'text-slate-700')}>Разчетено</button>
          <button type="button" role="tab" aria-selected={pane === 'doc'} onClick={() => setPane('doc')}
            className={cn('rounded px-3 py-1 text-sm', pane === 'doc' ? 'bg-slate-900 text-white' : 'text-slate-700')}>Документът</button>
        </div>
      )}
      <div className={cn(hasViewer && 'xl:grid xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] xl:gap-5')}>
      {hasViewer && (
        <DocumentViewer docId={doc.id} fileKind={doc.file_kind} hasFile={!!doc.storage_path} text={sourceText} terms={terms}
          tab={viewTab} onTab={setViewTab}
          className={cn('xl:sticky xl:top-4 xl:self-start', pane === 'doc' ? '' : 'hidden xl:flex')} />
      )}
      <div className={cn('min-w-0 space-y-4', hasViewer && pane === 'doc' && 'hidden xl:block')}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900" onMouseEnter={() => pointAt([result?.doc.number, result?.doc.date ? result.doc.date.split('-').reverse().join('.') : null])}>
            {kindLabel}{result?.doc.number ? ` № ${result.doc.number}` : ''}{result?.doc.date ? ` от ${/^\d{4}-\d{2}-\d{2}$/.test(result.doc.date) ? result.doc.date.split('-').reverse().join('.') : result.doc.date}` : ''}
          </h2>
          <Meta className="break-all">
            {doc.file_name}{readBy ? ` · ${readBy}` : ''}{Number(doc.cost_usd) > 0 ? ` · AI: $${Number(doc.cost_usd).toFixed(4)}` : ''}
          </Meta>
        </div>
        {doc.storage_path && (
          <Button asChild variant="outline" size="sm">
            <a href={`/api/inbox/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />Отвори файла</a>
          </Button>
        )}
      </div>

      {(doc.status === 'waiting' || doc.status === 'reading') && (
        <Note tone="info"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />{doc.status === 'reading' ? 'Чете се… (до минута)' : 'Чака да бъде прочетен.'}</Note>
      )}
      {doc.status === 'skipped' && (doc.readable
        ? (
          <div className="space-y-2">
            <Note tone="info">Файлът дойде, преди Prody да чете този вид документи.</Note>
            <Button variant="outline" onClick={() => reread(false)} disabled={!!busy}>{busy === 'reread' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}Прочети</Button>
          </div>
        )
        : <Note tone="info">{doc.error || 'Този файл не се чете.'}</Note>)}
      {doc.status === 'failed' && (
        <div className="space-y-2">
          <Note tone="danger">{doc.error || 'Документът не се прочете.'}</Note>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => reread(false)} disabled={!!busy}>{busy === 'reread' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}Прочети отново</Button>
            {isPdf && <Button variant="outline" onClick={() => reread(true)} disabled={!!busy}>{busy === 'image' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageIcon className="mr-2 h-4 w-4" />}Прочети като снимка</Button>}
            <Button variant="ghost" onClick={markDone} disabled={!!busy}><Check className="mr-2 h-4 w-4" />Готово, без доставка</Button>
          </div>
        </div>
      )}

      {doc.status === 'done' && (
        <Note tone="success">
          {delivery
            ? <>Направена е доставка <Link className="font-medium underline" href={`/deliveries/${delivery.id}`}>{formatDeliveryNumber(delivery.number)}</Link>{delivery.status === 'draft' ? ' (чернова: проверете и натиснете „Запиши и приеми“)' : ''}.</>
            : <>Отбелязан като готов, без доставка. <button type="button" className="underline" onClick={reopen} disabled={!!busy}>Върни за обработка</button></>}
        </Note>
      )}

      {doc.status === 'read' && result && (
        <>
          <ul className="space-y-1">{result.checks.map(c => <CheckRow key={c.key} c={c} />)}</ul>

          <div className="space-y-1.5 rounded-md border bg-slate-50 p-3" data-testid="inbox-direction">
            <div className="flex flex-wrap items-center gap-2">
              <SectionTitle className="text-sm">Вид</SectionTitle>
              <select className="h-9 rounded-md border bg-white px-2 text-sm" value={kind} disabled={!!busy}
                onChange={e => setKind(e.target.value as DocKind)} aria-label="Вид на документа">
                {DOC_KINDS.map(k => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}
              </select>
              {result.kind_by === 'person' && <Meta as="span">избран от човек</Meta>}
            </div>
            <SectionTitle className="text-sm">Посока на стоката</SectionTitle>
            <div className="flex flex-wrap gap-2">
              {([
                ['in', ArrowDownToLine],
                ['out', ArrowUpFromLine],
                ['internal', ArrowLeftRight],
              ] as const).map(([value, Icon]) => (
                <Button key={value} type="button" size="sm" variant={dir === value ? 'default' : 'outline'} disabled={!!busy}
                  aria-pressed={dir === value} onClick={() => setDirection(value)}>
                  {busy === 'direction' && dir !== value ? null : <Icon className="mr-1.5 h-4 w-4" />}{DIRECTION_LABEL[value]}
                </Button>
              ))}
            </div>
            <Meta>
              Продава / предава:{' '}
              <button type="button" className="underline decoration-dotted underline-offset-2" onMouseEnter={() => pointAt([result.doc.supplier.name, result.doc.supplier.eik, result.doc.supplier.vat_number])} onClick={() => pointAt([result.doc.supplier.name, result.doc.supplier.eik, result.doc.supplier.vat_number], true)}>
                {result.doc.supplier.name ?? '—'}{result.doc.supplier.eik ? ` (ЕИК ${result.doc.supplier.eik})` : ''}
              </button>
              {' · '}Купува / получава:{' '}
              <button type="button" className="underline decoration-dotted underline-offset-2" onMouseEnter={() => pointAt([result.doc.buyer.name, result.doc.buyer.eik, result.doc.buyer.vat_number])} onClick={() => pointAt([result.doc.buyer.name, result.doc.buyer.eik, result.doc.buyer.vat_number], true)}>
                {result.doc.buyer.name ?? '—'}{result.doc.buyer.eik ? ` (ЕИК ${result.doc.buyer.eik})` : ''}
              </button>
            </Meta>
            <Note tone={isDelivery ? 'success' : dir === 'unknown' ? 'warn' : 'info'} small>
              <span className="font-medium">Какво прави Prody: </span>{action.text}
              {dir === 'unknown' ? ' Нашите фирми се въвеждат в Настройки → Входящ мейл.' : ''}
            </Note>
            {ceo && (['invoice', 'proforma', 'credit_note'] as string[]).includes(kind) && (() => {
              const pay = paymentState(result.doc.payment, paidAt, sofiaToday())
              return (
                <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="inbox-payment">
                  <span className={cn('font-medium', pay.state === 'paid' ? 'text-emerald-800' : pay.state === 'overdue' ? 'text-red-800' : 'text-slate-700')}>
                    Плащане: {pay.text}{result.doc.totals.gross != null ? ` · ${money(result.doc.totals.gross)}${result.doc.currency && result.doc.currency !== 'BGN' && result.doc.currency !== 'EUR' ? ' ' + result.doc.currency : ''}` : ''}
                  </span>
                  {pay.state !== 'paid' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setPaid(true)}>{busy === 'paid' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}Платена</Button>}
                  {pay.by === 'person' && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setPaid(false)}>Не е платена</Button>}
                </div>
              )
            })()}
          </div>

          {showForm ? (
            <>

          <div className={cn('grid grid-cols-1 gap-3 md:grid-cols-3', hasViewer && 'xl:grid-cols-1 2xl:grid-cols-3')}>
            <div className="space-y-1">
              <SectionTitle className="text-sm">Доставчик</SectionTitle>
              <SupplierSelect value={supplierId} suppliers={suppliers} disabled={!!busy}
                onChange={id => rematch(id, null)} onCreated={s => setSuppliers(list => [...list, s])} />
              <Meta>В документа: {result.doc.supplier.name ?? '—'}{result.doc.supplier.eik ? `, ЕИК ${result.doc.supplier.eik}` : ''}</Meta>
            </div>
            <div className="space-y-1">
              <SectionTitle className="text-sm">Поръчка (ПР)</SectionTitle>
              <select className="h-10 w-full rounded-md border bg-white px-2 text-sm" value={orderId ?? ''} disabled={!!busy || !supplierId}
                onChange={e => rematch(supplierId, e.target.value || null)} aria-label="Поръчка">
                <option value="">— няма: Prody прави нова поръчка —</option>
                {supplierOrders.map(o => (
                  <option key={o.id} value={o.id}>{formatOrderNumber(o.number)} от {sofiaDate(o.created_at)}{o.status === 'received' ? ' (пристигнала)' : ''}</option>
                ))}
              </select>
              <Meta>{orderId ? 'Фактурата се сдвоява с тази поръчка; разпределението по обекти идва от нея.' : 'Prody прави поръчка с продуктите от документа и от нея доставката.'}</Meta>
            </div>
            <div className="space-y-1">
              <SectionTitle className="text-sm">Номер на документа</SectionTitle>
              <Input value={docNumber} onChange={e => setDocNumber(e.target.value)} aria-label="Номер на документа" />
              <Meta>Без ДДС {money(result.doc.totals.net)} · ДДС {money(result.doc.totals.vat)} · Общо {money(result.doc.totals.gross)} {result.doc.currency ?? ''}</Meta>
            </div>
          </div>

          <div className="space-y-2">
            <SectionTitle className="text-sm" count={`${chosen.length} от ${lines.length}`}>Редове</SectionTitle>
            {lines.length === 0 && <Meta className="italic">Няма разчетени редове.</Meta>}
            <ul className="divide-y rounded-md border">
              {lines.map(l => {
                const d = result.doc.lines[l.index]
                const cost = Number(l.unit_cost.replace(',', '.'))
                const jump = l.last_cost && Number.isFinite(cost) && Math.abs(cost - l.last_cost) / l.last_cost > 0.15
                const qtyDiff = l.ordered != null && Number(l.quantity) !== l.ordered
                return (
                  <li key={l.index} onMouseEnter={() => pointAt(lineTerms(d))}
                    className={cn('grid grid-cols-1 gap-2 p-3 lg:grid-cols-[1.4fr_1.6fr_auto]', hasViewer && 'xl:grid-cols-1 2xl:grid-cols-[1.4fr_1.6fr_auto]', !l.include && 'opacity-50')}>
                    <div className="flex min-w-0 items-start gap-2">
                      <Checkbox className="mt-1" checked={l.include} onCheckedChange={v => set(l.index, { include: v === true })} aria-label="Включи реда" />
                      <div className="min-w-0">
                        <button type="button" className="break-words text-left text-sm font-medium text-slate-900 hover:underline" title="Покажи в документа"
                          onClick={() => pointAt(lineTerms(d), true)}>{l.index + 1}. {d.name || '(без име)'}</button>
                        <Meta>
                          {[d.code && `код ${d.code}`, d.barcode && `баркод ${d.barcode}`].filter(Boolean).join(' · ')}
                          {(d.code || d.barcode) ? ' · ' : ''}
                          {d.quantity ?? '?'} {d.unit ?? 'бр.'} × {money(d.unit_price)} без ДДС{d.vat_rate != null ? ` (${d.vat_rate}%)` : ''} = {money(lineNet(d))}
                          {d.lot ? ` · партида ${d.lot}` : ''}{d.expiry ? ` · годен до ${d.expiry}` : ''}
                        </Meta>
                      </div>
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      {l.product && !l.picking ? (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="min-w-0 break-words font-medium">{l.product.name}</span>
                          {l.match !== 'none' && (
                            <span className={cn('rounded-full px-2 py-0.5 text-xs', l.sure ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900')}>{MATCH_LABEL[l.match]}</span>
                          )}
                          {!l.sure && l.include && (
                            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => set(l.index, { sure: true })} data-testid="inbox-confirm-line">
                              <Check className="mr-1 h-3.5 w-3.5" />Да, това е
                            </Button>
                          )}
                          <button type="button" className="text-xs text-primary underline" onClick={() => set(l.index, { picking: true })}>Смени</button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <ProductPicker placeholder="Търси продукт: име, код или баркод" onPick={p => set(l.index, { product: { id: p.id, name: p.name }, match: 'none', picking: false, sure: true, last_cost: p.suggested?.unit_cost ?? l.last_cost })} />
                          <div className="flex flex-wrap items-center gap-1.5">
                            {l.candidates.filter(c => c.id !== l.product?.id).map(c => (
                              <button key={c.id} type="button" className="rounded-full border px-2 py-0.5 text-xs hover:bg-slate-50"
                                onClick={() => set(l.index, { product: c, match: 'none', picking: false, sure: true })}>{c.name}</button>
                            ))}
                            <NewProductDialog categories={categories} supplierName={supplierName}
                              onCreated={p => set(l.index, { product: { id: p.id, name: p.name }, match: 'none', picking: false })} />
                            {l.picking && <button type="button" className="text-xs underline" onClick={() => set(l.index, { picking: false })}>Откажи</button>}
                          </div>
                        </div>
                      )}
                      {qtyDiff && <Meta className="text-amber-800">Поръчани: {l.ordered} бр.</Meta>}
                      {jump && <Meta className="text-amber-800">Последна доставна цена: {money(l.last_cost)}</Meta>}
                    </div>
                    <div className="grid grid-cols-2 gap-2 lg:w-56">
                      <label className="text-xs text-slate-600">Бройки
                        <Input inputMode="numeric" value={l.quantity} onChange={e => set(l.index, { quantity: e.target.value.replace(/[^\d]/g, '') })} className={cn(qtyDiff && 'border-amber-400')} />
                      </label>
                      <label className="text-xs text-slate-600">Цена с ДДС
                        <Input inputMode="decimal" value={l.unit_cost} onChange={e => set(l.index, { unit_cost: e.target.value.replace(/[^\d.,]/g, '') })} className={cn(jump && 'border-amber-400')} />
                      </label>
                    </div>
                  </li>
                )
              })}
            </ul>
            {result.match.missing_from_doc.length > 0 && orderId && (
              <Note tone="warn" small>
                Поръчани, но ги няма в документа (няма да влязат в доставката): {result.match.missing_from_doc.map(m => `${m.name} (${m.quantity} бр.)`).join(', ')}.
              </Note>
            )}
            <Meta>Общо за доставката: {money(total)} с ДДС</Meta>
          </div>

          {supplierId && (
            <div className="space-y-1.5 rounded-md border bg-slate-50 p-3">
              <SectionTitle className="text-sm">Указание за AI за документите на {supplierName}</SectionTitle>
              <Meta>Пише се веднъж и важи за всеки следващ документ от този доставчик, например „количеството е в кутии по 10 бр.“ или „цените в колона Ед. цена са с ДДС“.</Meta>
              <Textarea rows={2} value={hint} maxLength={2000} onChange={e => setHint(e.target.value)} />
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" onClick={saveHint} disabled={!!busy || hint === hintSaved}>{busy === 'hint' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Запази указанието</Button>
                {hint !== hintSaved ? <Meta as="span">Незапазено.</Meta> : null}
              </div>
            </div>
          )}

          {!senderKnown && senderEmail && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={remember} onCheckedChange={v => setRemember(v === true)} />
              <span>Запомни, че {senderEmail} е {supplierName ?? 'този доставчик'}</span>
            </label>
          )}
            </>
          ) : action.dispatch ? (
            <>
              <DispatchForm docId={doc.id} result={result} onPoint={(l, open) => pointAt(lineTerms(l), open)}
                extraButtons={<>
                  {rereadButtons}
                  <Button variant="ghost" onClick={markDone} disabled={!!busy}><Check className="mr-2 h-4 w-4" />Готово, без изписване</Button>
                </>} />
              {error && <Note tone="danger">{error}</Note>}
            </>
          ) : (
            <div className="space-y-1.5">
              <SectionTitle className="text-sm">Редове {result.doc.lines.length ? <Meta as="span">{result.doc.lines.length}</Meta> : null}</SectionTitle>
              {result.doc.lines.length ? (
                <ul className="divide-y rounded-md border text-sm">
                  {result.doc.lines.map((l, i) => (
                    <li key={i} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 px-3 py-2" onMouseEnter={() => pointAt(lineTerms(l))}>
                      <button type="button" className="min-w-0 break-words text-left hover:underline" title="Покажи в документа" onClick={() => pointAt(lineTerms(l), true)}>{i + 1}. {l.name}</button>
                      <span className="whitespace-nowrap text-slate-600">{l.quantity ?? '?'} {l.unit ?? 'бр.'}{l.unit_price != null ? ` × ${l.unit_price.toFixed(2).replace('.', ',')} без ДДС` : ''}</span>
                    </li>
                  ))}
                </ul>
              ) : <Meta>Няма редове със стока.</Meta>}
              <Meta>Документът остава тук за справка; натиснете „Готово“, когато е обработен.</Meta>
            </div>
          )}

          {!action.dispatch && (<>
          <div className="space-y-1 rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-950" data-testid="inbox-summary">
            <SectionTitle className="text-sm">Какво ще стане</SectionTitle>
            <ul className="list-disc space-y-0.5 pl-5">
              {(isDelivery ? deliverySummary({
                supplierName,
                orderNumber: orders.find(o => o.id === orderId)?.number ?? null,
                lines: chosen.filter(l => l.product).map(l => {
                  const c = Number(l.unit_cost.replace(',', '.'))
                  return { name: l.product!.name || result.doc.lines[l.index]?.name || '', quantity: Number(l.quantity) || 0, unit_cost: l.unit_cost !== '' && Number.isFinite(c) ? c : null, last_cost: l.last_cost }
                }),
                skipped: lines.length - chosen.length,
              }) : doneSummary(kind, dir)).map((t, i) => <li key={i}>{t}</li>)}
            </ul>
            <Meta>Записва се в Дневника, когато натиснете бутона.</Meta>
          </div>

          {error && <Note tone="danger">{error}</Note>}
          <div className="flex flex-wrap gap-2">
            {isDelivery && (
              <Button onClick={makeDelivery} disabled={!!busy || result.doc.kind === 'credit_note'}>
                {busy === 'delivery' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PackageCheck className="mr-2 h-4 w-4" />}{orderId ? 'Направи доставка (чернова)' : 'Направи поръчка и доставка (чернова)'}
              </Button>
            )}
            {rereadButtons}
            <Button variant={isDelivery ? 'ghost' : 'default'} onClick={markDone} disabled={!!busy}><Check className="mr-2 h-4 w-4" />{isDelivery ? 'Готово, без доставка' : 'Готово'}</Button>
          </div>
          {isDelivery && <Meta><FileText className="mr-1 inline h-3.5 w-3.5" />Черновата се отваря в Доставки: там проверявате разпределението и натискате „Запиши и приеми“.</Meta>}
          </>)}
        </>
      )}
      </div>
      </div>
    </section>
  )
}
