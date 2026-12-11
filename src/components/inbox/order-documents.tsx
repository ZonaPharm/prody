import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import { FileText } from 'lucide-react'
import { Meta, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { sofiaDate, sofiaToday } from '@/lib/date-utils'
import { paymentState } from '@/lib/inbox/payment'
import { DOC_KIND_LABEL, type DocKind } from '@/lib/inbox/types'

/**
 * The incoming documents paired with a supplier order (ПР): the invoice, the
 * delivery note, and (for the CEO only) the sum and whether it is paid. Nothing shown when there are none or the
 * inbox tables are not there yet.
 */
export async function OrderDocuments({ db, orderId, ceo }: { db: SupabaseClient<any, any, any>; orderId: string; ceo: boolean }) {
  // Incoming documents are the CEO's only (Владимир, 2026-12-11: „И то само за CEO“).
  if (!ceo) return null
  const { data, error } = await (db.from('inbox_documents') as any)
    .select('id, message_id, doc_kind, doc_number, doc_date, result, paid_at, created_at')
    .eq('supplier_order_id', orderId).in('status', ['read', 'done']).order('created_at')
  if (error || !data?.length) return null
  const today = sofiaToday()
  return (
    <section className="space-y-2 rounded-lg border bg-white p-4" data-testid="order-documents">
      <SectionTitle className="text-sm">Документи от пощата</SectionTitle>
      <ul className="divide-y rounded-md border text-sm">
        {data.map((d: any) => {
          const kind = (d.result?.doc?.kind ?? d.doc_kind) as DocKind | null
          const money = ['invoice', 'proforma', 'credit_note'].includes(kind ?? '')
          const pay = money && ceo ? paymentState(d.result?.doc?.payment, d.paid_at, today) : null
          const gross = d.result?.doc?.totals?.gross
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
              <Link href={`/documents/${d.message_id}`} className="inline-flex min-w-0 items-center gap-1.5 break-words font-medium hover:underline">
                <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                {kind ? DOC_KIND_LABEL[kind] : 'Документ'}{d.doc_number ? ` № ${d.doc_number}` : ''}{d.doc_date ? ` от ${sofiaDate(d.doc_date)}` : ''}
              </Link>
              <span className="flex flex-wrap items-center gap-2">
                {ceo && gross != null && <Meta as="span">{Number(gross).toFixed(2).replace('.', ',')}</Meta>}
                {pay && <span className={cn('rounded-full px-2 py-0.5 text-xs', pay.state === 'paid' ? 'bg-emerald-100 text-emerald-800' : pay.state === 'overdue' ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900')}>{pay.text}</span>}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
