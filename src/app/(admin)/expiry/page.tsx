import { notFound } from 'next/navigation'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { expiryPageData } from '@/lib/expiry/page-data'
import { ExpiryBoard } from '@/components/expiry/expiry-board'

export const dynamic = 'force-dynamic'

/** „Срок на годност“ for Офис (its own stock) and admins (any store). */
export default async function ExpiryPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const user = await requireDeliveriesAdmin()
  const { store } = await searchParams
  const data = await expiryPageData(createAdminClient(), user, store ?? null)
  if (!data) notFound()
  return <ExpiryBoard data={data} basePath="/expiry" />
}
