import { notFound } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { expiryPageData } from '@/lib/expiry/page-data'
import { ExpiryBoard } from '@/components/expiry/expiry-board'

export const dynamic = 'force-dynamic'

/** „Срок на годност“ for the store: what expires soon, what has expired. */
export default async function MyExpiryPage({ searchParams }: { searchParams: Promise<{ store?: string }> }) {
  const user = await requireAuth()
  const { store } = await searchParams
  const data = await expiryPageData(createAdminClient(), user, store ?? null)
  if (!data) notFound()
  return <ExpiryBoard data={data} basePath="/my-expiry" />
}
