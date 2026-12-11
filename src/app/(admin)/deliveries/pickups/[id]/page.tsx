import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireAuth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { canWorkDeliveries } from '@/lib/roles'
import { sofiaToday } from '@/lib/date-utils'
import { Button } from '@/components/ui/button'
import { mayDo, proposePickupTrip, proposeShipTrip } from '@/lib/pickups/pickups'
import { readDrivers, readOpenTrips, readPickup } from '@/lib/pickups/pickups-data'
import { PickupView } from '@/components/pickups/pickup-view'

export const dynamic = 'force-dynamic'

/**
 * „Вземане“ for Офис and admins (the layout lets only them in): who and when
 * takes it, „Взех ги“ for a driver who forgot, and where it goes from Офис.
 */
export default async function PickupPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAuth()
  if (!canWorkDeliveries(user)) notFound()
  const { id } = await params
  if (!isUuid(id)) notFound()
  const admin = createAdminClient() as any
  const [pickup, trips, drivers] = await Promise.all([
    readPickup(admin, id),
    readOpenTrips(admin).catch(() => []),
    readDrivers(admin).catch(() => []),
  ])
  if (!pickup) notFound()
  const today = sofiaToday()
  const who = { userId: user.id, storeId: user.store_id ?? null, office: true }
  const can = {
    set_aside: mayDo('set_aside', pickup, who),
    plan: mayDo('plan', pickup, who),
    picked: mayDo('picked', pickup, who),
    ship: mayDo('ship', pickup, who),
    cancel: mayDo('cancel', pickup, who),
  }
  return (
    <div className="max-w-4xl space-y-4">
      <Button asChild variant="ghost" size="sm"><Link href="/tasks"><ArrowLeft className="h-4 w-4" /> Задачи</Link></Button>
      <PickupView pickup={pickup} can={can} drivers={drivers} trips={trips} today={today} office
        pickupTrip={proposePickupTrip(trips, pickup.from_store_id, today)} shipTrip={proposeShipTrip(trips, pickup.to_store_id)} />
    </div>
  )
}
