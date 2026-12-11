import { requireAuth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { pricePageData } from '@/lib/price-changes/page-data'
import { PriceBoard } from '@/components/price-changes/price-board'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Нови цени' }

/** „Нови цени“ for the store: „Разбрах“, labels to swap, labels on the way. */
export default async function MyPriceChangesPage() {
  const user = await requireAuth()
  const data = await pricePageData(createAdminClient(), user, 'seller')
  return <PriceBoard data={data} />
}
