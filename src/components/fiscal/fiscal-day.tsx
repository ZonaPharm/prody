'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Empty, Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { ReceiptPaper } from './receipt-paper'
import { KLEN_DOC_LABEL } from '@/lib/fiscal/klen'
import type { FiscalDay } from '@/lib/fiscal/documents'

/**
 * A store's day on its касов апарат: what Prody printed, the card payments to compare
 * with the terminal's day close, and the X/Z reports exactly as the device printed them.
 */

const eur = (x: number) => `${x.toFixed(2)} €`
const time = (iso: string) => new Intl.DateTimeFormat('bg-BG', { timeZone: 'Europe/Sofia', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

export function FiscalDayView({ day, compact }: { day: FiscalDay; compact?: boolean }) {
  const [openDoc, setOpenDoc] = useState<number | null>(null)
  const cardTotal = day.cardPayments.reduce((s, p) => s + Math.round(p.amount * 100), 0) / 100

  return (
    <div className="space-y-4" data-testid="fiscal-day">
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-md border bg-white p-3">
          <p className="text-xs text-muted-foreground">В брой</p>
          <p className="text-lg font-semibold tabular-nums">{eur(day.sales.cash)}</p>
        </div>
        <div className="rounded-md border bg-white p-3">
          <p className="text-xs text-muted-foreground">С карта</p>
          <p className="text-lg font-semibold tabular-nums">{eur(day.sales.card)}</p>
        </div>
        <div className="rounded-md border bg-white p-3">
          <p className="text-xs text-muted-foreground">Сторно (в брой)</p>
          <p className="text-lg font-semibold tabular-nums">{eur(day.refunds.amount)}</p>
        </div>
      </div>
      <Meta>{day.sales.count} {day.sales.count === 1 ? 'бон' : 'бона'} от Prody{day.refunds.count ? `, ${day.refunds.count} сторно` : ''}.</Meta>

      <div>
        <SectionTitle count={day.cardPayments.length}>Плащания с карта (терминал)</SectionTitle>
        {day.cardPayments.length === 0 ? <Empty>Няма плащания с карта.</Empty> : (
          <div className="mt-2 overflow-hidden rounded-md border bg-white text-sm">
            {day.cardPayments.map((p, i) => (
              <div key={i} className="flex items-center justify-between gap-3 border-b px-3 py-2 last:border-0">
                <span className="tabular-nums text-muted-foreground">{time(p.printed_at)}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {p.receipt_number ? `бон ${p.receipt_number}` : ''}{p.rrn ? ` · RRN ${p.rrn}` : ''}{p.ac ? ` · AC ${p.ac}` : ''}
                </span>
                <span className="font-medium tabular-nums">{eur(p.amount)}</span>
              </div>
            ))}
            <div className="flex justify-between bg-slate-50 px-3 py-2 font-semibold">
              <span>Общо {day.cardPayments.length} плащания</span>
              <span className="tabular-nums">{eur(cardTotal)}</span>
            </div>
          </div>
        )}
        <Hint small className="mt-1">
          В края на деня приключете деня на терминала. Броят и сумата на терминала трябва да са същите като тук и като „карта“ в Z отчета.
        </Hint>
      </div>

      <div>
        <SectionTitle count={day.reports.length}>Отчети от касовия апарат</SectionTitle>
        {day.reports.length === 0 ? (
          <Empty>
            {day.documentsRead === 0
              ? 'Още няма нищо свалено от апарата за този ден. Касата сваля отчетите сама, когато е отворена в магазина.'
              : 'Няма X или Z отчет за този ден.'}
          </Empty>
        ) : (
          <div className="mt-2 space-y-2">
            {day.reports.map(d => (
              <div key={d.doc_number} className="rounded-md border bg-white">
                <button type="button" className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  onClick={() => setOpenDoc(openDoc === d.doc_number ? null : d.doc_number)}>
                  <span className="font-medium">{KLEN_DOC_LABEL[d.doc_type]}{d.z_number && d.doc_type === 'zreport' ? ` № ${d.z_number}` : ''}</span>
                  <span className="text-xs text-muted-foreground">док. {d.doc_number}{d.doc_datetime ? ` · ${d.doc_datetime}` : ''}</span>
                </button>
                {(openDoc === d.doc_number || (!compact && d.doc_type === 'zreport')) && (
                  <div className="border-t bg-slate-50 p-3"><ReceiptPaper lines={d.lines} /></div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

/** In the till: today's day for this store. */
export function FiscalDayDialog({ open, onOpenChange, storeId }: { open: boolean; onOpenChange: (o: boolean) => void; storeId: string }) {
  const [day, setDay] = useState<FiscalDay | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/fiscal/day?store_id=${encodeURIComponent(storeId)}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error || 'Не можа да се зареди')
      else setDay(json)
    } catch {
      setError('Няма интернет. Отчетите се виждат, когато интернетът се върне.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    // Loads when opened.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, storeId])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="fiscal-day-dialog">
        <DialogHeader><DialogTitle>Днешният ден</DialogTitle></DialogHeader>
        {error && <Note tone="danger">{error}</Note>}
        {loading && !day && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-slate-400" /></div>}
        {day && <FiscalDayView day={day} compact />}
        <Button variant="outline" className="h-10" disabled={loading} onClick={() => void load()}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Обнови'}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
