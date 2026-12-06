'use client'

import { useState } from 'react'
import { Loader2, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Note } from '@/components/ui/text'
import { RECEIPT_FOOTER_MAX_LINES, SLIP_SEPARATOR, SLIP_WIDTH, cleanFooterLine, receiptFooterLines } from '@/lib/fiscal/erpnet'

const fill = (lines: string[]) => Array.from({ length: RECEIPT_FOOTER_MAX_LINES }, (_, i) => lines[i] ?? '')

/** What Н-18 requires and the device prints itself: shown, never edited. */
function Fixed({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div className="rounded bg-slate-100 px-2 py-1 text-slate-500">
      <span className="flex items-center justify-end gap-1 font-sans text-[10px] uppercase tracking-wide text-slate-400">
        <Lock className="h-3 w-3" /> {label}
      </span>
      {children}
    </div>
  )
}

/**
 * Настройки → Касови апарати → „Текст на бона“: the part of the store's receipt that
 * is not mandatory (Владимир 06.12): up to 5 lines of free text and „Обслужи Ви: …“,
 * printed after the payment. The preview is built by the same function as the till.
 */
export function ReceiptTextEditor({
  deviceId,
  storeName,
  initialLines,
  initialSellerLine,
  onSaved,
  onCancel,
}: {
  deviceId: string
  storeName: string
  initialLines: string[]
  initialSellerLine: boolean
  onSaved: () => void
  onCancel: () => void
}) {
  const [lines, setLines] = useState<string[]>(fill(initialLines))
  const [sellerLine, setSellerLine] = useState(initialSellerLine)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const preview = receiptFooterLines({ lines, sellerLine, sellerName: 'Мария' })

  async function save() {
    setBusy(true)
    setError('')
    const res = await fetch(`/api/fiscal/devices/${deviceId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receipt_footer: lines.map(cleanFooterLine), receipt_seller_line: sellerLine }),
    })
    const j = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setError(j.error || 'Грешка'); return }
    onSaved()
  }

  return (
    <div className="grid gap-4 rounded-md border bg-slate-50 p-3 lg:grid-cols-2" data-testid="receipt-text-editor">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Тук се променя само незадължителната част на бона: текстът в края, след плащането.
          Фирмата, обектът, артикулите, сумите, УНП и данните от картата се печатат винаги и не се променят.
        </p>
        <div className="space-y-2">
          <span className="text-sm font-medium">Текст в края на бона (до {RECEIPT_FOOTER_MAX_LINES} реда, излиза центриран)</span>
          {lines.map((line, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                className="h-11 font-mono"
                value={line}
                maxLength={SLIP_WIDTH}
                placeholder={i === 0 ? 'Благодарим Ви!' : i === 1 ? 'www.zonapharm.com' : ''}
                onChange={e => setLines(ls => ls.map((l, j) => (j === i ? e.target.value : l)))}
                data-testid={`receipt-line-${i}`}
              />
              <span className={`w-12 shrink-0 text-right text-xs ${line.length >= SLIP_WIDTH ? 'text-amber-700' : 'text-muted-foreground'}`}>
                {line.length}/{SLIP_WIDTH}
              </span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Празен ред между два текста остава като празен ред на бона.</p>
        </div>
        <label className="flex items-start gap-3 rounded-md border bg-white p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={sellerLine} onChange={e => setSellerLine(e.target.checked)} data-testid="receipt-seller-line" />
          <span>
            <span className="font-medium">Ред „Обслужи Ви: име на продавача“</span>
            <span className="block text-muted-foreground">С името, с което продавачът е влязъл в Prody.</span>
          </span>
        </label>
        {error && <Note tone="danger" small>{error}</Note>}
        <div className="flex gap-2">
          <Button className="h-11" disabled={busy} onClick={() => void save()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Запиши текста'}
          </Button>
          <Button variant="outline" className="h-11" onClick={onCancel}>Отказ</Button>
        </div>
      </div>

      <div>
        <p className="mb-1 text-sm font-medium">Как ще изглежда бонът</p>
        <div className="mx-auto w-fit max-w-full overflow-x-auto rounded border bg-white p-3 font-mono text-[11px] leading-[1.35] shadow-sm" data-testid="receipt-preview">
          <div className="space-y-1" style={{ width: `calc(${SLIP_WIDTH}ch + 1rem)` }}>
            <Fixed label="в апарата">
              <div className="text-center">ЗОНАФАРМ ООД</div>
              <div className="text-center">ЕИК ……</div>
              <div className="text-center">{storeName}</div>
              <div className="text-center">адрес на обекта</div>
            </Fixed>
            <Fixed label="задължително">
              <div className="flex justify-between"><span>Артикул</span><span>5,00 Б</span></div>
              <div className="flex justify-between font-bold"><span>ОБЩА СУМА</span><span>5,00</span></div>
              <div className="flex justify-between"><span>В БРОЙ / КАРТА</span><span>5,00</span></div>
            </Fixed>
            <Fixed label="от терминала">
              <div>{SLIP_SEPARATOR}</div>
              <div>данни от картата (само при карта)</div>
            </Fixed>
            {preview.length > 0 && (
              <div className="rounded bg-emerald-50 px-2 py-1 text-emerald-900 ring-1 ring-emerald-300" data-testid="receipt-preview-own">
                <div>{SLIP_SEPARATOR}</div>
                {preview.map((l, i) => <div key={i} className="whitespace-pre">{l || ' '}</div>)}
              </div>
            )}
            <Fixed label="задължително">
              <div>№ на бона, дата и час</div>
              <div>УНП, № на апарата</div>
              <div className="text-center">QR код · ФИСКАЛЕН БОН</div>
            </Fixed>
          </div>
        </div>
        <p className="mt-1 text-center text-xs text-muted-foreground">Зеленото е вашият текст. В прегледа продавачът е „Мария“.</p>
      </div>
    </div>
  )
}
