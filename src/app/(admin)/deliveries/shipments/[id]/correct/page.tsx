import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { isUuid } from '@/lib/deliveries/api'
import { getShipment } from '@/lib/deliveries/work'
import { formatShipmentNumber } from '@/lib/deliveries/format'
import { sofiaDateTime } from '@/lib/date-utils'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'
import { ReceiptCorrection } from '@/components/deliveries/receipt-correction'
import { PageHeader } from '@/components/ui/text'

export const dynamic = 'force-dynamic'

/**
 * An admin fixes a store's acceptance after the fact (a seller typed the wrong
 * number): how many really arrived, per line, with a reason. Only for accepted shipments.
 */
export default async function CorrectReceiptPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ from?: string }>
}) {
  const user = await requireDeliveriesAdmin({ adminOnly: true })
  const { id } = await params
  const sp = await searchParams
  if (!isUuid(id)) notFound()
  const supabase = await createServerSupabaseClient()
  const shipment = await getShipment(supabase, id)
  if (!shipment) notFound()
  const back = sp.from === 'problems' ? '/deliveries/problems' : `/deliveries/trips/${shipment.trip_id}`
  if (!['received', 'received_with_issues'].includes(shipment.status)) redirect(back)

  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader
        back={<Button asChild variant="ghost" size="icon"><Link href={back} aria-label="Назад"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        title={<>Поправи приемането в {shipment.store_name}</>}
        intro={<>Пратка {formatShipmentNumber(shipment.number)}{shipment.receiver ? `, приета от ${shipment.receiver}` : ''}{shipment.received_at ? ` на ${sofiaDateTime(shipment.received_at)}` : ''}. Напишете колко са дошли реално само на редовете, които са записани грешно.</>}
      />
      <ReceiptCorrection
        shipmentId={shipment.id}
        number={shipment.number}
        storeName={shipment.store_name}
        lines={shipment.lines.map(l => ({ id: l.id, name: l.product_name, qty: l.qty, received_qty: l.received_qty, sku: l.product_sku, image: l.image }))}
        userName={user.display_name}
        doneHref={back}
      />
    </div>
  )
}
