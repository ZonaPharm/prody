import { notFound } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { loadMeetingsPage } from '@/lib/meetings/page-data'
import { MeetingsView } from '@/components/meetings/meetings-view'

export const dynamic = 'force-dynamic'

/** „Срещи“ for sellers: the room that is always open and the meetings they are invited to. */
export default async function MyMeetingsPage({ searchParams }: { searchParams: Promise<{ join?: string }> }) {
  if (!meetingsEnabled()) notFound()
  const user = await requireAuth()
  const { join } = await searchParams
  return <MeetingsView data={await loadMeetingsPage(user, 'seller')} joinId={join} />
}
