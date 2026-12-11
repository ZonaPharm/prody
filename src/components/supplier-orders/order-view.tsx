'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ArrowLeft, ArrowRight, Check, Copy, Loader2, Mail, PackageCheck, Pencil, Printer, X } from 'lucide-react'
import { ProductThumb } from '@/components/deliveries/product-picker'
import { PlanEditor, planNumbers, type PlanText } from '@/components/deliveries/plan-editor'
import { planRows } from '@/lib/deliveries/plan'
import { distributionStores, storesInPlans } from '@/lib/deliveries/distribution-stores'
import type { StoreOption } from '@/lib/deliveries/queries'
import { useStoreStock } from '@/components/deliveries/use-store-stock'
import { currentStockOf } from '@/lib/deliveries/store-stock'
import { overPlannedLine, planText, planTotals } from '@/lib/supplier-orders/plan'
import { OrderStatusBadge } from './order-status-badge'
import { OrderLinesTable, StoreTotals } from './order-lines-table'
import { splitTable } from '@/lib/supplier-orders/split-table'
import { formatOrderNumber, orderTotals } from '@/lib/supplier-orders/format'
import { formatDeliveryNumber } from '@/lib/deliveries/format'
import { sofiaDateTime } from '@/lib/date-utils'
import type { OrderDetail } from '@/lib/supplier-orders/queries'
import { cn } from '@/lib/utils'
import { Hint, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'

/**
 * A sent, arrived or cancelled order. Steps on top (Поръчана → Изпратена →
 * Пристигна → Доставка) and one big button for what comes next: when the goods
 * come, "Пристигна" makes the delivery and opens it to check against the invoice.
 * Each line shows its split per store; until the goods come it can be changed
 * ("Промени разпределението"), and "Пристигна" carries it into the delivery.
 */
export function OrderView({ order, stores, text, mailReady, justSent }: {
  order: OrderDetail
  /** Active stores, the warehouse among them. */
  stores: StoreOption[]
  /** The order as the supplier sees it, for "Копирай текста". */
  text: string
  mailReady: boolean
  justSent: 'email' | 'manual' | null
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<'' | 'arrived' | 'resend' | 'cancel' | 'plan' | 'share'>('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState('')
  const t = orderTotals(order.lines)
  const warehouseName = stores.find(s => s.is_warehouse)?.name ?? 'Офис'
  const shopStores = distributionStores(stores, storesInPlans(order.lines.map(l => l.plan)))
  const split = planTotals(order.lines)
  const table = splitTable(order.lines, stores)
  const canPlan = order.status === 'sent'
  // While editing: product_id → typed text per store.
  const [plans, setPlans] = useState<Record<string, PlanText> | null>(null)
  const [planSaved, setPlanSaved] = useState(false)
  // „сега N“ under each store while the split is being changed.
  const stockNow = useStoreStock(plans ? order.lines.map(l => l.product.id) : [])
  const warehouseId = stores.find(s => s.is_warehouse)?.id

  function startPlan() {
    setPlanSaved(false)
    setError('')
    setPlans(Object.fromEntries(order.lines.map(l => [l.product.id, planText(l.plan)])))
  }

  async function setShare(share: boolean) {
    setBusy('share')
    setError('')
    try {
      await post(`/api/supplier-orders/${order.id}/plan`, { expected_updated_at: order.updated_at, items: [], share_plan: share })
      router.refresh()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function savePlan() {
    if (!plans) return
    const over = overPlannedLine(order.lines.map(l => ({ name: l.product.name, quantity: l.quantity, plan: planNumbers(plans[l.product.id] ?? {}) })))
    if (over) { setError(over); return }
    setBusy('plan')
    setError('')
    try {
      await post(`/api/supplier-orders/${order.id}/plan`, {
        expected_updated_at: order.updated_at,
        items: order.lines.map(l => ({ product_id: l.product.id, plan: planRows(planNumbers(plans[l.product.id] ?? {})) })),
      })
      setPlans(null)
      setPlanSaved(true)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }
  const deliveryGone = order.status === 'received' && (!order.delivery_id || order.delivery_status === 'cancelled')

  async function post(url: string, body?: unknown) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Грешка')
    return data
  }

  async function arrived() {
    setBusy('arrived')
    setError('')
    try {
      const data = await post(`/api/supplier-orders/${order.id}/arrived`)
      router.push(`/deliveries/${data.delivery_id}`)
    } catch (e: any) {
      setError(e.message)
      setBusy('')
    }
  }

  async function resend() {
    if (!confirm(`Да изпратя ли ${formatOrderNumber(order.number)} отново до ${order.supplier.order_emails.join(', ')}?`)) return
    setBusy('resend')
    setError('')
    try {
      await post(`/api/supplier-orders/${order.id}/send`, { via: 'email' })
      router.refresh()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function cancel() {
    setBusy('cancel')
    setError('')
    try {
      await post(`/api/supplier-orders/${order.id}/cancel`, { reason })
      setCancelOpen(false)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  async function copyText() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Копирането не мина')
    }
  }

  const sentText = order.sent_via === 'manual'
    ? `поръчана сами${order.sender ? ` (${order.sender})` : ''}`
    : `по имейл до ${order.sent_to.join(', ')}${order.send_count > 1 ? `, ${order.send_count} пъти` : ''}`

  const steps = [
    { label: 'Поръчка', detail: `${t.lines} ${t.lines === 1 ? 'продукт' : 'продукта'}, ${t.units} бр.`, done: true },
    { label: 'Изпратена', detail: order.sent_at ? sofiaDateTime(order.sent_at) : '—', done: !!order.sent_at },
    { label: 'Пристигна', detail: order.received_at ? sofiaDateTime(order.received_at) : 'чака стоката', done: order.status === 'received' },
    {
      label: 'Доставка',
      detail: order.delivery_number != null ? formatDeliveryNumber(order.delivery_number) : order.delivery_id ? 'чернова: сверете' : '—',
      done: order.delivery_status != null && order.delivery_status !== 'draft' && order.delivery_status !== 'cancelled',
    },
  ]
  const current = order.status === 'cancelled' ? -1 : steps.findIndex(s => !s.done)

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        back={<Button asChild variant="ghost" size="icon"><Link href="/deliveries/orders" aria-label="Назад към поръчките"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        title={<span className="inline-flex flex-wrap items-center gap-3">Поръчка {formatOrderNumber(order.number)}<OrderStatusBadge status={order.status} className="tracking-normal" /></span>}
        intro={<>
          {order.supplier.name}{order.supplier.phone ? <> · <a className="underline" href={`tel:${order.supplier.phone}`}>{order.supplier.phone}</a></> : ''}
          {order.creator ? ` · създадена от ${order.creator}` : ''}
        </>}
      />

      {justSent && order.status === 'sent' && (
        <Note tone="success">
          {justSent === 'email' ? `Поръчката тръгна по имейл до ${order.sent_to.join(', ')}. Копие има и във вашата поща.` : 'Отбелязана е като поръчана. Сега чака стоката.'}
        </Note>
      )}

      {order.status !== 'cancelled' && (
        <ol className="grid grid-cols-4 gap-1 rounded-xl border bg-white p-2" aria-label="Стъпки">
          {steps.map((s, i) => {
            const state = s.done ? 'done' : i === current ? 'current' : 'todo'
            return (
              <li key={s.label} className="p-2" aria-current={state === 'current' ? 'step' : undefined}>
                <span className={cn(
                  'flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold',
                  state === 'done' && 'bg-emerald-600 text-white',
                  state === 'current' && 'bg-primary text-primary-foreground ring-4 ring-primary/15',
                  state === 'todo' && 'bg-slate-100 text-slate-500',
                )}>{state === 'done' ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
                <span className="mt-1.5 block text-xs font-semibold sm:text-sm">{s.label}</span>
                <span className="block truncate text-[11px] text-muted-foreground sm:text-xs">{s.detail}</span>
              </li>
            )
          })}
        </ol>
      )}

      {error && <Note tone="danger">{error}</Note>}

      {/* The one next step */}
      {(order.status === 'sent' || deliveryGone) && (
        <button
          type="button"
          onClick={arrived}
          disabled={!!busy}
          className="flex w-full items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-left text-primary-foreground shadow-sm hover:opacity-95 disabled:opacity-70"
        >
          <span>
            <span className="block text-xs uppercase tracking-wide opacity-75">Следваща стъпка, когато стоката дойде</span>
            <span className="block text-base font-semibold">Пристигна: направи доставка от поръчката</span>
            <span className="block text-xs opacity-80">Ще се отвори доставка с тези продукти. Сверете я с фактурата: бройки, цени, махнете недошлото, добавете дошлото извън поръчката.</span>
          </span>
          {busy === 'arrived' ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" /> : <PackageCheck className="h-6 w-6 shrink-0" />}
        </button>
      )}
      {order.status === 'received' && !deliveryGone && order.delivery_id && (
        <Link
          href={`/deliveries/${order.delivery_id}`}
          className="flex items-center justify-between gap-3 rounded-xl bg-primary px-4 py-3 text-primary-foreground shadow-sm hover:opacity-95"
        >
          <span>
            <span className="block text-xs uppercase tracking-wide opacity-75">{order.delivery_status === 'draft' ? 'Следваща стъпка' : 'Стоката'}</span>
            <span className="block text-base font-semibold">
              {order.delivery_status === 'draft' ? 'Сверете доставката с фактурата и я запазете' : `Доставка ${formatDeliveryNumber(order.delivery_number)}`}
            </span>
          </span>
          <ArrowRight className="h-5 w-5 shrink-0" />
        </Link>
      )}
      {order.status === 'cancelled' && (
        <Note tone="danger">
          Отказана{order.cancelled_at ? ` на ${sofiaDateTime(order.cancelled_at)}` : ''}{order.cancel_reason ? `: ${order.cancel_reason}` : ''}.
        </Note>
      )}

      <section className="min-w-0 rounded-xl border bg-white" aria-label="Какво поръчахме">
        <div className="space-y-1.5 border-b p-3">
          <SectionTitle
            count={`${t.lines} ${t.lines === 1 ? 'продукт' : 'продукта'}, ${t.units} бр.`}
            action={canPlan && !plans ? (
              <Button size="sm" variant="outline" onClick={startPlan} disabled={!!busy}>
                <Pencil className="mr-1.5 h-4 w-4" />Промени разпределението
              </Button>
            ) : undefined}
          >
            Какво поръчахме и за кой обект
          </SectionTitle>
          <div className="text-xs" data-testid="order-plan-status">
            {plans ? (
              <Hint small>Напишете колко бройки за кой магазин. Каквото остане, е за {warehouseName}.</Hint>
            ) : planSaved ? (
              <span className="text-emerald-700">Разпределението е записано. Когато стоката дойде, доставката ще е разпределена така.</span>
            ) : split.units > 0 ? (
              <Meta as="span">
                За всеки продукт: колко бройки отиват в кой обект; {warehouseName} взима остатъка.
                {order.status === 'received' && ' Сега разпределението се сменя в доставката.'}
              </Meta>
            ) : canPlan ? (
              <span className="text-amber-700">
                Нищо не е разпределено: всичко ще остане в {warehouseName}.{' '}
                <button type="button" className="underline" onClick={startPlan}>Разпредели по магазини</button>
              </span>
            ) : (
              <Meta as="span">Без разпределение по магазини: всичко е за {warehouseName}.</Meta>
            )}
          </div>
        </div>

        {plans ? (
          <ul className="divide-y">
            {order.lines.map((l, i) => {
              const editing = plans[l.product.id] ?? {}
              return (
                <li key={l.product.id} className="space-y-1.5 p-3" data-testid="order-view-line">
                  <div className="flex items-center gap-3">
                    <span className="w-5 text-xs text-slate-400 tabular-nums">{i + 1}</span>
                    <ProductThumb src={l.product.image} size={36} />
                    <div className="min-w-0 flex-1 break-words text-sm font-medium">{l.product.name}</div>
                    <span className="whitespace-nowrap text-base font-semibold tabular-nums">{l.quantity} бр.</span>
                  </div>
                  <div className="rounded-md bg-slate-50 p-2 sm:ml-8">
                    <PlanEditor
                      quantity={l.quantity}
                      stores={shopStores}
                      warehouseName={warehouseName}
                      plan={editing}
                      onChange={plan => setPlans(p => ({ ...(p ?? {}), [l.product.id]: plan }))}
                      current={currentStockOf(l.product.id, stockNow.stock, stockNow.min, warehouseId) ?? null}
                      disabled={busy === 'plan'}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        ) : (
          <>
            {table && (
              <div className="border-b p-3">
                <Meta className="mb-1.5">Общо по обекти</Meta>
                <StoreTotals split={table} />
              </div>
            )}
            <OrderLinesTable
              split={table}
              lines={order.lines.map(l => ({
                name: l.product.name,
                image: l.product.image,
                quantity: l.quantity,
                meta: <>наличност сега {l.product.quantity_on_hand} бр.{l.note ? ` · бележка: ${l.note}` : ''}</>,
              }))}
            />
          </>
        )}
        {plans && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t p-3">
            <Hint small className="mr-auto">Може да го сменяте, докато стоката не е дошла. После се сменя в доставката.</Hint>
            <Button variant="ghost" onClick={() => setPlans(null)} disabled={busy === 'plan'}>Назад</Button>
            <Button onClick={savePlan} disabled={busy === 'plan'}>
              {busy === 'plan' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}Запиши разпределението
            </Button>
          </div>
        )}
        {order.notes && <p className="border-t p-3 text-sm"><span className="font-medium">Бележка към поръчката:</span> {order.notes}</p>}
      </section>

      <section className="min-w-0 space-y-2.5 rounded-xl border bg-white p-3" aria-label="За доставчика">
        <SectionTitle>За доставчика</SectionTitle>
        {order.sent_at && <Meta>Изпратена {sentText}.</Meta>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={copyText}>
            {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}{copied ? 'Копирано' : 'Копирай текста'}
          </Button>
          <Button size="sm" variant="outline" asChild>
            <a href={`/print/supplier-order/${order.id}`} target="_blank" rel="noreferrer"><Printer className="mr-1.5 h-4 w-4" />Печат</a>
          </Button>
          {order.status === 'sent' && order.supplier.order_emails.length > 0 && mailReady && (
            <Button size="sm" variant="outline" onClick={resend} disabled={!!busy}>
              {busy === 'resend' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mail className="mr-1.5 h-4 w-4" />}Изпрати пак
            </Button>
          )}
        </div>
        {canPlan && !plans && split.units > 0 ? (
          <label className="flex cursor-pointer items-start gap-2 rounded-lg border bg-slate-50 px-3 py-2 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4" checked={order.share_plan} disabled={!!busy}
              onChange={e => void setShare(e.target.checked)} />
            <span>
              <span className="font-medium">{order.supplier.name} вижда и разпределението по обекти</span>
              {busy === 'share' && <Loader2 className="ml-2 inline h-3.5 w-3.5 animate-spin" />}
              <span className="block text-xs text-muted-foreground">
                {order.share_plan
                  ? 'В имейла и на печат вижда същата таблица като горе, а в копирания текст: списък за всеки обект. Така опакова поотделно.'
                  : 'Сега вижда само продуктите и бройките. Отметнете, за да получи и колоните по обекти.'}
              </span>
            </span>
          </label>
        ) : split.units > 0 ? (
          <Meta>{order.share_plan ? 'Доставчикът получи и разпределението по обекти.' : 'Доставчикът не вижда разпределението.'}</Meta>
        ) : null}
      </section>

      {order.status === 'sent' && (
        <div className="text-right">
          <Button variant="ghost" className="text-red-600" onClick={() => { setReason(''); setCancelOpen(true) }}>
            <X className="mr-1.5 h-4 w-4" />Откажи поръчката
          </Button>
        </div>
      )}

      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Отказ на {formatOrderNumber(order.number)}</DialogTitle>
            <DialogDescription>
              Например доставчикът няма стоката или поръчката е по грешка. Доставчикът не се уведомява от приложението: кажете му сами.
            </DialogDescription>
          </DialogHeader>
          <Input value={reason} onChange={e => setReason(e.target.value)} placeholder="Причина" maxLength={500} autoFocus />
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelOpen(false)}>Назад</Button>
            <Button variant="destructive" onClick={cancel} disabled={busy === 'cancel' || reason.trim().length < 3}>
              {busy === 'cancel' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Откажи поръчката
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
