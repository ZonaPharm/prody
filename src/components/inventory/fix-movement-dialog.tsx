'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Meta, Note } from '@/components/ui/text'
import { sofiaDate } from '@/lib/date-utils'
import { fixPreview, type HistoryEntry } from '@/lib/products/history'

/**
 * „Поправи“ on a line of „История“: undo it, or set the count it should have
 * had. It writes new movements through the batches; the line itself stays.
 * CEO and every admin (Владимир, 06.12.2026).
 */
export function FixMovementDialog({ productId, entry, where, stockNow, storeName, onClose, onFixed }: {
  productId: string
  entry: HistoryEntry
  /** „Заимов“ or „Офис → Варна“. */
  where: string
  stockNow: Record<string, number>
  storeName: (id: string | null) => string
  onClose: () => void
  onFixed: () => void
}) {
  const fix = entry.fixable!
  const isCorrection = fix.kind === 'correction'
  const [mode, setMode] = useState<'undo' | 'qty'>('undo')
  const [qtyText, setQtyText] = useState(String(fix.current))
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const newQty = mode === 'undo' ? 0 : Number(qtyText.trim().replace(/^[−–]/, '-'))
  const typed = mode === 'undo' || (qtyText.trim() !== '' && Number.isFinite(newQty))
  const preview = typed ? fixPreview(fix, newQty, stockNow, storeName) : null
  const canSave = !!preview && !preview.blocked && reason.trim() !== '' && !saving

  const current = isCorrection ? (fix.current > 0 ? `+${fix.current}` : String(fix.current)) : String(fix.current)
  const label = `${entry.title} ${current} бр., ${where}, ${sofiaDate(entry.at)}`

  async function save() {
    if (!canSave) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/products/${productId}/history/fix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movement_ids: fix.movementIds, new_qty: newQty, reason: reason.trim(), label }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error || 'Поправката не се записа. Опитайте пак.')
      onFixed()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Поправката не се записа. Опитайте пак.')
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Поправи движението</DialogTitle>
          <DialogDescription>{label}{entry.person ? ` · ${entry.person}` : ''}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {entry.fixes.length > 0 && (
            <Note small>
              Вече е поправяно:{' '}
              {entry.fixes.map(f => `${f.oldQty} → ${f.newQty} (${f.person ?? '?'}, ${sofiaDate(f.at)})`).join('; ')}
            </Note>
          )}

          <div className="space-y-2" role="radiogroup" aria-label="Какво да се направи">
            <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${mode === 'undo' ? 'border-slate-900 bg-slate-50' : ''}`}>
              <input type="radio" name="fix-mode" className="mt-1" checked={mode === 'undo'} onChange={() => setMode('undo')} />
              <span>
                <span className="block font-medium">Отмени изцяло</span>
                <Meta as="span">Като че ли движението не е станало.</Meta>
              </span>
            </label>
            <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${mode === 'qty' ? 'border-slate-900 bg-slate-50' : ''}`}>
              <input type="radio" name="fix-mode" className="mt-1" checked={mode === 'qty'} onChange={() => setMode('qty')} />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{isCorrection ? 'Правилната промяна е' : 'Правилната бройка е'}</span>
                <Input
                  inputMode={isCorrection ? 'text' : 'numeric'}
                  className="mt-2 w-28"
                  value={qtyText}
                  onFocus={() => setMode('qty')}
                  onChange={e => { setMode('qty'); setQtyText(e.target.value) }}
                  aria-label={isCorrection ? 'Правилната промяна' : 'Правилната бройка'}
                />
                {isCorrection && <Meta className="mt-1">С минус, ако бройката е намаляла (например −2).</Meta>}
              </span>
            </label>
          </div>

          {preview && (
            preview.blocked
              ? <Note tone={preview.change === 0 ? 'info' : 'danger'} small>{preview.text}</Note>
              : <Hint small>{preview.text}</Hint>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="fix-reason">Причина</Label>
            <Textarea
              id="fix-reason"
              rows={2}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Например: заредено по грешка 10 вместо 1"
            />
            <Meta>Ще се вижда в историята на продукта и в Дневника, с вашето име.</Meta>
          </div>

          {error && <Note tone="danger" small>{error}</Note>}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={onClose} disabled={saving}>Отказ</Button>
            <Button onClick={save} disabled={!canSave}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Запиши поправката
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
