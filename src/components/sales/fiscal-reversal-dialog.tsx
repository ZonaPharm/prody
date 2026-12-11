'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Hint, Meta, Note } from '@/components/ui/text'
import { BridgeError, printReceipt } from '@/lib/fiscal/bridge'
import { buildReversalRequest, operatorErrorAllowed, operatorErrorDeadline, terminalOnDevice, REVERSAL_REASON_LABEL, type PaymentMethod, type ReceiptLine, type ReversalReason, type VatGroup } from '@/lib/fiscal/erpnet'
import type { TillDevice } from '@/lib/fiscal/server'
import { sofiaToday } from '@/lib/date-utils'

type Prepared = {
  device: TillDevice
  original: { receipt_id: string; unp: string; receiptNumber: string; receiptDateTime: string; fiscalMemorySerial: string }
  line: { name: string; quantity: number; unitPrice: number; vatGroup: VatGroup }
  payment: PaymentMethod
  /** Units on the sale row; line.quantity is what this сторно takes back. */
  rowQuantity?: number
}

type Step =
  | { s: 'loading' }
  | { s: 'error'; text: string }
  | { s: 'ready'; p: Prepared }
  | { s: 'printing'; p: Prepared }
  | { s: 'unknown'; p: Prepared; fiscal: Record<string, unknown> }

/**
 * How the money goes back: a card paid on a terminal next to the till is given back in
 * cash (that is how the stores refund, 05.12.2026), so the сторно is a cash one and
 * the device counts it out of the drawer. Only an X register that drives its own
 * terminal refunds to the card.
 */
export function refundPayment(p: { payment: PaymentMethod; device: { card_terminal?: boolean | null; model?: string | null } }): PaymentMethod {
  return p.payment === 'card' && !terminalOnDevice(p.device) ? 'cash' : p.payment
}

/**
 * Сторно of a sale that has a касов бон: printed on the store's device (from this
 * computer, through ErpNet.FP), then sent to Prody, which voids the sale and returns
 * the stock. Without the printed сторно the sale stays.
 */
export function FiscalReversalDialog({ saleId, quantity, open, onClose, onDone }: {
  saleId: string
  /** Units to take back; fewer than the row holds is a partial сторно. Default: the whole row. */
  quantity?: number
  open: boolean
  onClose: () => void
  onDone: () => void
}) {
  const [step, setStep] = useState<Step>({ s: 'loading' })
  const [reason, setReason] = useState<ReversalReason>('refund')
  // The id the returned units get (partial сторно); one per dialog, so „Да, излезе“
  // after a lost answer records the same сторно.
  const [partId] = useState(() => crypto.randomUUID())

  useEffect(() => {
    if (!open) return
    let gone = false
    // Loads what the сторно needs each time the dialog opens.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStep({ s: 'loading' })
    fetch(`/api/fiscal/reversal?sale_id=${saleId}`)
      .then(async r => {
        const j = await r.json().catch(() => ({}))
        if (gone) return
        if (!r.ok) setStep({ s: 'error', text: j.error || 'Грешка' })
        else if (!j.fiscal) setStep({ s: 'error', text: 'Тази продажба няма касов бон.' })
        else {
          const p = j as Prepared
          // Never more than the row still holds (another сторно may have taken some).
          const units = quantity != null ? Math.min(quantity, p.line.quantity) : p.line.quantity
          setStep({ s: 'ready', p: { ...p, rowQuantity: p.line.quantity, line: { ...p.line, quantity: units } } })
        }
      })
      .catch(() => { if (!gone) setStep({ s: 'error', text: 'Няма интернет. Сторното иска интернет.' }) })
    return () => { gone = true }
  }, [open, saleId, quantity])

  async function send(p: Prepared, fiscal: Record<string, unknown>) {
    const res = await fetch('/api/sales/void', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p.line.quantity < (p.rowQuantity ?? p.line.quantity)
        ? { sale_id: saleId, reason, fiscal, quantity: p.line.quantity, part_id: partId }
        : { sale_id: saleId, reason, fiscal }),
    })
    if (!res.ok) {
      const j = await res.json().catch(() => ({}))
      setStep({ s: 'error', text: `Сторно бонът излезе, но не се записа в Prody: ${j.error || res.status}. Не печатайте пак; кажете на администратор.` })
      return
    }
    onDone()
  }

  async function print(p: Prepared) {
    setStep({ s: 'printing', p })
    const line: ReceiptLine = { name: p.line.name, quantity: p.line.quantity, unitPrice: p.line.unitPrice, vatGroup: p.line.vatGroup }
    const request = buildReversalRequest({ original: p.original, lines: [line], payment: refundPayment(p), reason, operator: p.device.operator, operatorPassword: p.device.operator_password })
    const receiptId = crypto.randomUUID()
    const base = { receipt_id: receiptId, device_id: p.device.id, unp: p.original.unp, request, printed_at: new Date().toISOString() }
    try {
      const r = await printReceipt(p.device.bridge_url, p.device.printer_id, request, receiptId.replace(/-/g, ''), { reversal: true })
      if (!r.ok) { setStep({ s: 'error', text: `Касовият апарат не отпечата сторното: ${r.error}` }); return }
      await send(p, { ...base, receipt_number: r.receiptNumber ?? null, receipt_datetime: r.receiptDateTime ?? null, fiscal_memory_serial: r.fiscalMemorySerial ?? null, confirmed_by_hand: !r.receiptNumber })
    } catch (e) {
      if (e instanceof BridgeError && e.kind === 'unknown') {
        setStep({ s: 'unknown', p, fiscal: { ...base, receipt_number: null, receipt_datetime: null, fiscal_memory_serial: null, confirmed_by_hand: true } })
      } else {
        setStep({ s: 'error', text: e instanceof Error ? `${e.message}. Сторното се прави от компютъра в магазина, където е касовият апарат.` : 'Няма връзка с касовия апарат' })
      }
    }
  }

  const total = step.s === 'ready' || step.s === 'printing' || step.s === 'unknown' ? step.p.line.unitPrice * step.p.line.quantity : 0

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && step.s !== 'printing') onClose() }}>
      <DialogContent className="sm:max-w-md" data-testid="reversal-dialog">
        <DialogHeader><DialogTitle>Сторно с касов бон</DialogTitle></DialogHeader>
        {step.s === 'loading' && <Loader2 className="h-6 w-6 animate-spin" />}
        {step.s === 'error' && <><Note tone="danger">{step.text}</Note><Button variant="outline" className="h-11" onClick={onClose}>Затвори</Button></>}
        {(step.s === 'ready' || step.s === 'printing') && (
          <>
            <p className="text-sm"><b>{step.p.line.name}</b> × {step.p.line.quantity} = <b className="tabular-nums">{total.toFixed(2)} €</b></p>
            {step.p.rowQuantity != null && step.p.line.quantity < step.p.rowQuantity && (
              <Meta>Сторно на {step.p.line.quantity} от {step.p.rowQuantity} бр. Остават продадени {step.p.rowQuantity - step.p.line.quantity} бр.</Meta>
            )}
            <Meta>Бон № {step.p.original.receiptNumber} · УНП {step.p.original.unp}</Meta>
            <fieldset className="space-y-2" disabled={step.s === 'printing'}>
              <legend className="mb-1 text-sm font-medium">Причина</legend>
              {(Object.keys(REVERSAL_REASON_LABEL) as ReversalReason[]).map(r => {
                // Н-18 чл. 31, ал. 4: operator error only until the 7th of the next month.
                const late = r === 'operator-error' && !operatorErrorAllowed(step.p.original.receiptDateTime, sofiaToday())
                return (
                  <label key={r} className={`flex min-h-10 items-center gap-2 rounded-md border px-3 py-2 text-sm ${late ? 'opacity-60' : ''}`}>
                    <input type="radio" name="reason" disabled={late} checked={reason === r} onChange={() => setReason(r)} />
                    <span>{REVERSAL_REASON_LABEL[r]}{late && <> (само до {operatorErrorDeadline(step.p.original.receiptDateTime)?.split('-').reverse().join('.')})</>}</span>
                  </label>
                )
              })}
            </fieldset>
            <Hint small>Сторно бонът се печата на касовия апарат на магазина. После продажбата се сторнира и бройките се връщат.</Hint>
            {step.p.payment === 'card' && !terminalOnDevice(step.p.device) && (
              <Note tone="info" small>Платено е с карта. Парите се връщат <b>в брой</b> и сторно бонът излиза „в брой“. В касата трябва да има достатъчно пари.</Note>
            )}
            {step.p.payment === 'card' && terminalOnDevice(step.p.device) && (
              <Note tone="warn" small>Платено е с карта на терминала. Парите по картата се връщат отделно: на касовия апарат, меню „Пинпад“ → „Анулиране“ (трябва ви служебният бон от плащането).</Note>
            )}
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button className="h-12 sm:flex-1" disabled={step.s === 'printing'} onClick={() => void print(step.p)}>
                {step.s === 'printing' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Печатай сторно'}
              </Button>
              <Button variant="outline" className="h-12 sm:flex-1" disabled={step.s === 'printing'} onClick={onClose}>Отказ</Button>
            </div>
          </>
        )}
        {step.s === 'unknown' && (
          <>
            <Note tone="warn">Касовият апарат не върна отговор. Излезе ли сторно бонът?</Note>
            <div className="flex flex-col gap-2 sm:flex-row-reverse">
              <Button className="h-12 sm:flex-1" onClick={() => void send(step.p, step.fiscal)}>Да, излезе</Button>
              <Button variant="outline" className="h-12 sm:flex-1" onClick={() => setStep({ s: 'ready', p: step.p })}>Не</Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
