import { notFound } from 'next/navigation'
import { requireAuth } from '@/lib/auth'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { loadMeetingsPage } from '@/lib/meetings/page-data'
import { MeetingsView } from '@/components/meetings/meetings-view'

export const dynamic = 'force-dynamic'

/** „Срещи“ for admins (all meetings, „Насрочи среща“) and Офис (its own). */
export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ join?: string; rec?: string }> }) {
  if (!meetingsEnabled()) notFound()
  const user = await requireAuth()
  const { join, rec } = await searchParams
  return <MeetingsView data={await loadMeetingsPage(user, 'admin')} joinId={join} recId={rec} />
}
