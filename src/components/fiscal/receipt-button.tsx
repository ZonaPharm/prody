'use client'

import { useState } from 'react'
import { Loader2, ReceiptText } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Note, Meta, SectionTitle } from '@/components/ui/text'
import { ReceiptPaper } from './receipt-paper'
import { receiptFromRequest } from '@/lib/fiscal/klen'
import { REVERSAL_REASON_LABEL, type ReversalReason } from '@/lib/fiscal/erpnet'
import type { ReceiptView } from '@/lib/fiscal/documents'

/**
 * The small receipt icon next to a sale: opens the receipt 1:1, as the device printed
 * it (read from the device's memory), with its сторно receipts under it.
 */
export function ReceiptButton({ saleGroupId, className }: { saleGroupId: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const [receipts, setReceipts] = useState<ReceiptView[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setError(null)
    setReceipts(null)
    try {
      const res = await fetch(`/api/fiscal/receipt?sale_group_id=${encodeURIComponent(saleGroupId)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error || 'Бонът не можа да се зареди'); return }
      setReceipts(json.receipts ?? [])
    } catch {
      setError('Няма връзка. Опитайте пак.')
    }
  }

  return (
    <>
      <button type="button" title="Касов бон" aria-label="Касов бон" data-testid="receipt-button"
        onClick={() => { setOpen(true); void load() }}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 ${className ?? ''}`}>
        <ReceiptText className="h-4 w-4" />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md" data-testid="receipt-dialog">
          <DialogHeader><DialogTitle>Касов бон</DialogTitle></DialogHeader>
          {error && <Note tone="danger">{error}</Note>}
          {!error && receipts === null && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
          {receipts?.length === 0 && <Note>Тази продажба няма касов бон от Prody.</Note>}
          {receipts?.map(r => (
            <div key={r.id} className="space-y-2">
              {r.kind === 'reversal' && (
                <SectionTitle className="mt-2">Сторно{r.reason ? ` · ${REVERSAL_REASON_LABEL[r.reason as ReversalReason] ?? r.reason}` : ''}</SectionTitle>
              )}
              {r.document ? (
                <ReceiptPaper lines={r.document.lines} />
              ) : (
                <>
                  <Note tone="warn" small>
                    Текстът от касовия апарат още не е свален: касата го взима сама, когато е отворена в магазина.
                    Долу е бонът по данните, които Prody изпрати на апарата.
                  </Note>
                  <ReceiptPaper faded lines={receiptFromRequest(r.request, { kind: r.kind, receiptNumber: r.receipt_number, printedAt: r.printed_at })} />
                </>
              )}
              <Meta>№ {r.receipt_number ?? '—'} · УНП {r.unp}{r.confirmed_by_hand ? ' · потвърден на ръка' : ''}</Meta>
            </div>
          ))}
        </DialogContent>
      </Dialog>
    </>
  )
}
