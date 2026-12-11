import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { createAdminClient } from '@/lib/supabase/admin'
import { pricePageData } from '@/lib/price-changes/page-data'
import { PriceBoard } from '@/components/price-changes/price-board'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Смени на цени' }

/** „Смени на цени“: CEO approvals, Офис labels to print/send, every change of 30 days. */
export default async function PriceChangesPage() {
  const user = await requireDeliveriesAdmin()
  const data = await pricePageData(createAdminClient(), user, 'admin')
  return <PriceBoard data={data} />
}
