'use client'

import { useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Hint, Meta, Note } from '@/components/ui/text'
import { formatMoney } from '@/lib/deliveries/format'
import { MODE_TEXT, type Mode } from '@/lib/price-changes/model'
import { cn } from '@/lib/utils'

/** GET /api/price-changes/preview */
export type PricePreview = {
  name: string
  price: number | null
  labelKind: string
  stores: { name: string; units: number; warehouse: boolean }[]
  units: number
  waiting: { newPrice: number; mode: Mode | null; at: string } | null
  ceoFor: Record<Mode, boolean>
}

const MODES: Mode[] = ['labels', 'sellout', 'now']

/**
 * „Нова цена“ when an admin saves a new price for a product that has units somewhere
 * (Владимир, 11.12): what happens with the stickers must be chosen, and the CEO
 * approves the change unless the CEO makes it. Cancel keeps the form as it is.
 *
 * A „Готов“ product has no sticker of ours, but a price may be stuck on it by hand and
 * Prody does not know that per unit: asked once here. „Не“ = the till only.
 */
export function PriceChangeDialog({ preview, newPrice, onCancel, onConfirm, busy }: {
  preview: PricePreview | null
  newPrice: number | null
  onCancel: () => void
  onConfirm: (mode: Mode, note: string, sticker: boolean | null) => void
  busy: boolean
}) {
  const [mode, setMode] = useState<Mode | null>(null)
  const [note, setNote] = useState('')
  const [sticker, setSticker] = useState<boolean | null>(null)
  const open = !!preview
  const noLabel = preview?.labelKind === 'none'
  // „Готов“ without a price on the units: nothing to choose for stickers.
  const noPrice = noLabel && sticker === false
  const chosen: Mode | null = noPrice ? 'now' : mode
  const ready = !!chosen && (!noLabel || sticker != null)
  const waits = chosen ? preview?.ceoFor[chosen] : preview ? Object.values(preview.ceoFor).some(Boolean) : false
  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !busy) onCancel() }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{noPrice ? 'Нова цена' : 'Нова цена: какво става с етикетите?'}</DialogTitle>
          <DialogDescription>
            {preview?.name}: {formatMoney(preview?.price ?? null)} → <b>{formatMoney(newPrice)}</b>
          </DialogDescription>
        </DialogHeader>
        {preview && (
          <div className="min-h-0 space-y-3 overflow-y-auto">
            <Meta>В обектите сега: {preview.stores.map(s => `${s.name} ${s.units} бр.`).join(', ')}</Meta>
            {noLabel && (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm font-medium">Продуктът е „Готов“ (без наш етикет). Има ли цена, залепена на бройките?</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Има ли цена на бройките">
                  {([[true, 'Да, залепена е отделно'], [false, 'Не, няма цена на тях']] as const).map(([v, t]) => (
                    <button key={t} type="button" role="radio" aria-checked={sticker === v} onClick={() => setSticker(v)}
                      className={cn('rounded-md border px-3 py-2 text-sm transition-colors',
                        sticker === v ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'hover:bg-slate-50')}>
                      {t}
                    </button>
                  ))}
                </div>
                {noPrice && <Hint small>Сменя се само цената в касата. Магазините виждат новата цена и натискат „Разбрах“.</Hint>}
              </div>
            )}
            {preview.waiting && (
              <Note tone="warn">Вече чака одобрение цена {formatMoney(preview.waiting.newPrice)}. Новото предложение ще я замени.</Note>
            )}
            {!noPrice && (!noLabel || sticker != null) && <div className="space-y-2" role="radiogroup" aria-label="Какво става с етикетите">
              {MODES.map(m => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                  className={cn('w-full rounded-lg border p-3 text-left transition-colors',
                    mode === m ? 'border-primary bg-primary/5 ring-2 ring-primary/30' : 'hover:bg-slate-50')}>
                  <p className="font-medium">{MODE_TEXT[m].title}</p>
                  <p className="mt-0.5 text-sm text-slate-600">{MODE_TEXT[m].detail}</p>
                </button>
              ))}
            </div>}
            <Input placeholder="Бележка към CEO (по желание)" maxLength={500} value={note} onChange={e => setNote(e.target.value)} />
            {waits
              ? <Hint small>Цената чака одобрение от CEO. Дотогава касата продава на старата.</Hint>
              : <Hint small>Цената влиза в сила веднага.</Hint>}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={busy}>Отказ</Button>
          <Button onClick={() => ready && chosen && onConfirm(chosen, note, noLabel ? sticker : null)} disabled={!ready || busy}>
            {busy ? 'Записва…' : waits ? 'Изпрати за одобрение' : 'Смени цената'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
