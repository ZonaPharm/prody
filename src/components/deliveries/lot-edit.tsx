'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CalendarClock, Loader2, Pencil } from 'lucide-react'
import { EXPIRY_TONE, expiryTone, formatExpiry, lotLabel, LOT_MAX, parseExpiry } from '@/lib/products/lots'
import { sofiaToday } from '@/lib/date-utils'
import { cn } from '@/lib/utils'

/**
 * Партида и срок of one saved delivery line: the text when there is one, and a
 * small button that opens the fix. The units may already be in the stores; the
 * catalogue follows the new values for all of them.
 */
export function LotEdit({ deliveryId, itemId, lot, expiry }: {
  deliveryId: string
  itemId: string
  lot: string | null
  expiry: string | null
}) {
  const [open, setOpen] = useState(false)
  const has = !!(lot || expiry)
  const tone = expiry ? expiryTone(expiry, sofiaToday()) : 'ok'
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {has && (
        <span className={cn('inline-flex items-center gap-1', EXPIRY_TONE[tone].text)}>
          <CalendarClock className="h-3.5 w-3.5" aria-hidden />
          {lotLabel({ lot_number: lot, expiry_date: expiry })}
          {tone !== 'ok' && <span className="font-medium">({EXPIRY_TONE[tone].word})</span>}
        </span>
      )}
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
        {has ? <><Pencil className="h-3 w-3" aria-hidden />Поправи</> : '+ Партида и срок'}
      </button>
      {open && <LotDialog deliveryId={deliveryId} itemId={itemId} lot={lot} expiry={expiry} onClose={() => setOpen(false)} />}
    </div>
  )
}

function LotDialog({ deliveryId, itemId, lot, expiry, onClose }: {
  deliveryId: string
  itemId: string
  lot: string | null
  expiry: string | null
  onClose: () => void
}) {
  const router = useRouter()
  const [lotText, setLotText] = useState(lot ?? '')
  const [expiryText, setExpiryText] = useState(expiry ? formatExpiry(expiry) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const parsed = parseExpiry(expiryText)

  async function save() {
    if (!parsed.ok) return setError('Срокът не е дата. Напишете месец (05.2027) или дата (31.05.2027).')
    setBusy(true)
    setError('')
    try {
      const res = await fetch(`/api/deliveries/${deliveryId}/items/${itemId}/lot`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lot_number: lotText.trim() || null, expiry_date: parsed.iso }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data?.error || 'Партидата не можа да се запише')
      onClose()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Партидата не можа да се запише')
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Партида и срок на годност</DialogTitle>
          <DialogDescription>По избор. Важи за всички бройки от този ред, и в магазините. Празно поле изтрива.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span>Партида</span>
            <Input value={lotText} maxLength={LOT_MAX} onChange={e => setLotText(e.target.value)} aria-label="Партида" />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Годен до</span>
            <Input value={expiryText} inputMode="numeric" placeholder="ММ.ГГГГ" aria-label="Годен до"
              aria-invalid={!parsed.ok || undefined}
              className={cn(!parsed.ok && 'border-red-500')}
              onChange={e => setExpiryText(e.target.value.replace(/[^0-9./-]/g, ''))} />
          </label>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Назад</Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Запази
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
