import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { isUuid } from '@/lib/deliveries/api'
import { createAdminClient } from '@/lib/supabase/admin'
import { Button } from '@/components/ui/button'
import { Meta, PageHeader } from '@/components/ui/text'
import { Fold } from '@/components/ui/fold'
import { sofiaDateTime } from '@/lib/date-utils'
import { getMessage } from '@/lib/inbox/queries'
import { AutoRefresh } from '@/components/inbox/inbox-actions'
import { MessageActions } from '@/components/inbox/message-actions'
import { DocumentCard } from '@/components/inbox/document-card'
import { isCeo } from '@/lib/roles'
import { withoutPayment } from '@/lib/inbox/payment'
import { getCategories } from '@/lib/db/categories'

export const dynamic = 'force-dynamic'

/** One message from the mailbox: each attached document, read and checked, with „Направи доставка“. */
export default async function InboxMessagePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireDeliveriesAdmin({ adminOnly: true })
  // Paid or not: only the CEO sees it.
  const ceo = isCeo(user)
  const { id } = await params
  if (!isUuid(id)) notFound()
  const [data, categories] = await Promise.all([getMessage(createAdminClient(), id), getCategories()])
  if (!data) notFound()
  const { message, documents } = data
  const busy = documents.some((d: any) => d.status === 'waiting' || d.status === 'reading')

  return (
    <div className="max-w-[1800px] space-y-4">
      <PageHeader
        back={<Button asChild variant="ghost" size="icon"><Link href="/deliveries/inbox" aria-label="Назад към входящите"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        title={message.subject || '(без тема)'}
        intro={<span className="break-all">{message.from_name ? `${message.from_name} · ` : ''}{message.from_email} · {sofiaDateTime(message.received_at ?? message.created_at)}</span>}
        actions={<MessageActions id={message.id} status={message.status} />}
      />
      {busy && <AutoRefresh />}
      {message.body_text && (
        <Fold id="inbox-body" title="Текст на писмото">
          <pre className="whitespace-pre-wrap break-words rounded-md border bg-white p-3 text-sm text-slate-700">{message.body_text}</pre>
        </Fold>
      )}
      {documents.length === 0 && <Meta className="italic">В писмото няма прикачени документи.</Meta>}
      {documents.map((d: any) => (
        <DocumentCard
          key={d.id}
          doc={ceo ? d : { ...d, paid_at: null, result: withoutPayment(d.result) }}
          ceo={ceo}
          suppliers={data.suppliers}
          orders={data.orders}
          delivery={data.deliveries.find(x => x.id === d.delivery_id) ?? null}
          senderEmail={message.from_email}
          senderKnown={data.senderKnown}
          hints={data.hints}
          categories={(categories as any[]).map(c => ({ id: c.id, name: c.name }))}
        />
      ))}
    </div>
  )
}
