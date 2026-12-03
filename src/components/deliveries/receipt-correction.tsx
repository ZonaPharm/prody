'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Loader2, PenLine } from 'lucide-react'
import {
  changeText,
  correctionChanges,
  correctionError,
  recorded,
  type CorrectionLine,
} from '@/lib/deliveries/receipt-correction'
import { formatShipmentNumber } from '@/lib/deliveries/format'
import { sofiaDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import { postJson, useNow } from './checklist-ui'
import { ProductThumb } from './product-picker'
import { Meta, Note } from '@/components/ui/text'

/**
 * "Поправи приемането": per line what was sent, what the store recorded, and a box
 * for what really arrived. The admin types only where it differs, writes why, sees
 * each change in words (and what happens to the stock) and signs.
 */
export function ReceiptCorrection({ shipmentId, number, storeName, lines, userName, doneHref }: {
  shipmentId: string
  number: number
  storeName: string
  lines: (CorrectionLine & { sku: string | null; image: string | null })[]
  userName: string
  doneHref: string
}) {
  const router = useRouter()
  const now = useNow()
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const { changes, error: typedError } = correctionChanges(lines, typed)

  function review() {
    const err = typedError ?? correctionError(changes, note)
    if (err) return setError(err)
    setError('')
    setOpen(true)
  }

  async function submit() {
    setBusy(true)
    setError('')
    try {
      await postJson(`/api/deliveries/shipments/${shipmentId}/correct-receipt`, {
        lines: changes.map(c => ({ line_id: c.line_id, received_qty: c.to })),
        note: note.trim(),
      }, 'Поправката не мина')
      setOpen(false)
      router.push(doneHref)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setBusy(false)
      setOpen(false)
    }
  }

  return (
    <div className="space-y-4">
      <ul className="divide-y rounded-lg border bg-white">
        {lines.map(l => {
          const was = recorded(l)
          const raw = typed[l.id] ?? ''
          const to = raw.trim() === '' ? was : Number(raw)
          const valid = Number.isInteger(to) && to >= 0 && to <= l.qty
          const changed = valid && to !== was
          const missing = valid ? l.qty - to : null
          return (
            <li key={l.id} className={cn('flex flex-col gap-3 px-3 py-3 md:flex-row md:items-center', changed && 'bg-amber-50/70')} data-testid="correction-row">
              <div className="flex min-w-0 flex-1 gap-3">
                <ProductThumb src={l.image} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="font-medium leading-tight">{l.name}</div>
                  {l.sku && <div className="text-xs text-muted-foreground">{l.sku}</div>}
                  <div className="mt-0.5 text-sm">
                    Изпратени <b className="tabular-nums">{l.qty}</b> · записани като получени{' '}
                    <b className={cn('tabular-nums', was < l.qty && 'text-red-700')}>{was}</b>
                    {was < l.qty && <span className="text-red-700"> (липсват {l.qty - was})</span>}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-3 md:justify-end">
                <label className="flex items-center gap-2 text-sm">
                  <span className="whitespace-nowrap">Реално получени</span>
                  <Input
                    className="h-11 w-20 text-center text-lg font-semibold tabular-nums"
                    inputMode="numeric"
                    placeholder={String(was)}
                    value={raw}
                    onChange={e => { setTyped(prev => ({ ...prev, [l.id]: e.target.value.replace(/[^0-9]/g, '') })); setError('') }}
                    aria-label={`Реално получени: ${l.name}`}
                  />
                </label>
                <span className={cn('min-w-[6.5rem] text-sm font-medium', !valid ? 'text-red-700' : missing ? 'text-red-700' : 'text-emerald-700')}>
                  {!valid ? `най-много ${l.qty}` : missing ? `липсват ${missing}` : 'всички са дошли'}
                </span>
              </div>
            </li>
          )
        })}
      </ul>

      <section className="space-y-3 rounded-lg border bg-white p-4">
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Защо поправяте</span>
          <Input value={note} onChange={e => { setNote(e.target.value); setError('') }} placeholder="Напр. продавачът написа липсващите вместо получените" aria-label="Защо поправяте" />
        </label>
        <Note small>
          Поправката се записва в историята на пратката с Вашето име. Ако са дошли повече, отколкото е записано, разликата се връща в наличността на {storeName}. Ако са по-малко, разликата излиза от наличността и се отваря проблем за решение.
        </Note>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={review}><PenLine className="mr-2 h-4 w-4" />Поправи приемането</Button>
          <span className="text-sm text-muted-foreground">{changes.length ? `${changes.length} ${changes.length === 1 ? 'ред се променя' : 'реда се променят'}` : 'Нищо не е променено'}</span>
        </div>
      </section>

      <Dialog open={open} onOpenChange={o => { if (!busy) setOpen(o) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Поправка на {formatShipmentNumber(number)}</DialogTitle></DialogHeader>
          <ul className="space-y-2 text-sm" data-testid="correction-summary">
            {changes.map(c => (
              <li key={c.line_id} className="rounded-md border border-amber-200 bg-amber-50 p-2">
                <span className="font-medium">{c.name}</span>
                <span className="block">{changeText(c, storeName)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm">Причина: „{note.trim()}“</p>
          <Meta>{userName} · {sofiaDateTime(now)}</Meta>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>Назад</Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PenLine className="mr-2 h-4 w-4" />}Подписвам
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
