import { requireAuth } from '@/lib/auth'
import { leavePageData } from '@/lib/leave/page-data'
import { LeaveBoard } from '@/components/leave/leave-board'

export const dynamic = 'force-dynamic'

/** „Отпуски“ for sellers: ask for leave and see who is off when. */
export default async function MyLeavePage() {
  const user = await requireAuth()
  const { data, missing } = await leavePageData(user.id, false)
  return <LeaveBoard data={data} me={user.id} ceo={false} missing={missing} />
}
