import { AlertTriangle, CheckCircle2, FileText, Loader2, OctagonAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DOC_KIND_LABEL, type DocKind } from '@/lib/inbox/types'
import type { InboxDocSummary } from '@/lib/inbox/queries'

/** One file of a message: its kind and number, and how it stands. */
export function DocChip({ doc }: { doc: InboxDocSummary }) {
  const label = doc.doc_kind ? DOC_KIND_LABEL[doc.doc_kind as DocKind] ?? 'Документ' : doc.file_name
  const tone =
    doc.status === 'done' ? 'border-slate-200 bg-slate-50 text-slate-500'
    : doc.status === 'failed' || doc.level === 'bad' ? 'border-red-200 bg-red-50 text-red-800'
    : doc.level === 'warn' ? 'border-amber-200 bg-amber-50 text-amber-900'
    : doc.level === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
    : 'border-slate-200 bg-white text-slate-700'
  const Icon =
    doc.status === 'waiting' || doc.status === 'reading' ? Loader2
    : doc.status === 'done' ? CheckCircle2
    : doc.status === 'failed' || doc.level === 'bad' ? OctagonAlert
    : doc.level === 'warn' ? AlertTriangle
    : doc.level === 'ok' ? CheckCircle2 : FileText
  const state =
    doc.status === 'waiting' ? 'чака четене'
    : doc.status === 'reading' ? 'чете се…'
    : doc.status === 'failed' ? 'не се прочете'
    : doc.status === 'skipped' ? (doc.readable ? 'може да се прочете' : 'не се чете')
    : doc.status === 'done' ? (doc.delivery_id ? 'доставка' : 'готово')
    : doc.level === 'bad' ? 'има несъответствия'
    : doc.level === 'warn' ? 'да се провери'
    : 'наред'
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs', tone)}>
      <Icon className={cn('h-3.5 w-3.5 shrink-0', doc.status === 'reading' || doc.status === 'waiting' ? 'animate-spin' : '')} />
      <span className="truncate">{label}{doc.doc_number ? ` № ${doc.doc_number}` : ''}</span>
      {doc.direction && doc.direction !== 'in' && doc.status !== 'done' && (
        <span className="shrink-0 font-medium">· {doc.direction === 'out' ? 'изходящ' : doc.direction === 'internal' ? 'между нашите фирми' : 'посока?'}</span>
      )}
      <span className="shrink-0 opacity-75">· {state}</span>
    </span>
  )
}
