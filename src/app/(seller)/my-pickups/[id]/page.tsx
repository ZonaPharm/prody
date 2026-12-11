import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireAuth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { isUuid } from '@/lib/deliveries/api'
import { sofiaToday } from '@/lib/date-utils'
import { Button } from '@/components/ui/button'
import { mayDo } from '@/lib/pickups/pickups'
import { readPickup } from '@/lib/pickups/pickups-data'
import { PickupView } from '@/components/pickups/pickup-view'

export const dynamic = 'force-dynamic'

/**
 * „Вземане“ for the store the goods leave („Отделих ги“) and for a driver who
 * works in a store („Взех ги“). Nobody else sees it here.
 */
export default async function MyPickupPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireAuth()
  const { id } = await params
  if (!isUuid(id)) notFound()
  const pickup = await readPickup(createAdminClient() as any, id)
  if (!pickup) notFound()
  const storeId = user.store_id ?? null
  if (pickup.from_store_id !== storeId && pickup.driver_id !== user.id) notFound()
  const who = { userId: user.id, storeId, office: false }
  const can = { set_aside: mayDo('set_aside', pickup, who), picked: mayDo('picked', pickup, who) }
  return (
    <div className="max-w-3xl space-y-4">
      <Button asChild variant="ghost" size="sm"><Link href="/my-tasks"><ArrowLeft className="h-4 w-4" /> Задачи</Link></Button>
      <PickupView pickup={pickup} can={can} today={sofiaToday()} office={false} />
    </div>
  )
}
