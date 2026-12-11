import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { isUuid } from '@/lib/deliveries/api'
import { getShipment } from '@/lib/deliveries/work'
import { formatShipmentNumber, formatTripNumber } from '@/lib/deliveries/format'
import { Button } from '@/components/ui/button'
import { ArrowLeft } from 'lucide-react'
import { ShipmentChecklist } from '@/components/deliveries/shipment-checklist'
import { PageHeader } from '@/components/ui/text'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadActive } from '@/lib/price-changes/data'
import { PackPriceLabels, type PackLabelRow } from '@/components/price-changes/pack-price-labels'

export const dynamic = 'force-dynamic'

export default async function PackShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireDeliveriesAdmin()
  const { id } = await params
  if (!isUuid(id)) notFound()
  const supabase = await createServerSupabaseClient()
  const shipment = await getShipment(supabase, id)
  if (!shipment) notFound()
  if (shipment.status !== 'packing' || shipment.trip_status !== 'open') redirect(`/deliveries/trips/${shipment.trip_id}`)

  // New price labels printed for this store and not sent yet: they ride this shipment.
  const priceLabels: PackLabelRow[] = await loadActive(createAdminClient(), { id: user.id }, shipment.store_id)
    .then(l => l.items.filter(i => i.step === 'send').map(i => ({ rowId: i.rowId, name: i.name, units: i.units, newPrice: i.newPrice })))
    .catch(e => {
      console.error('pack price labels failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return []
    })

  return (
    <div className="space-y-4 max-w-5xl">
      <PageHeader
        back={<Button asChild variant="ghost" size="icon"><Link href={`/deliveries/trips/${shipment.trip_id}`} aria-label="Назад"><ArrowLeft className="h-4 w-4" /></Link></Button>}
        title={<>Опаковане · {shipment.store_name}</>}
        intro={<>Пратка {formatShipmentNumber(shipment.number)} в курс {formatTripNumber(shipment.trip_number)}. Отметнете всеки ред, който е в кашоните. Ако нещо липсва или е повредено, „Не е наред“.</>}
      />
      <PackPriceLabels shipmentId={shipment.id} storeName={shipment.store_name} rows={priceLabels} />
      <ShipmentChecklist
        mode="pack"
        shipmentId={shipment.id}
        number={shipment.number}
        storeName={shipment.store_name}
        lines={shipment.lines}
        userName={user.display_name}
        doneHref={`/deliveries/trips/${shipment.trip_id}`}
      />
    </div>
  )
}
