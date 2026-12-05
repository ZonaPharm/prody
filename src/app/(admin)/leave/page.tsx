import { requireAuth } from '@/lib/auth'
import { isCeo } from '@/lib/roles'
import { leavePageData } from '@/lib/leave/page-data'
import { LeaveBoard } from '@/components/leave/leave-board'

export const dynamic = 'force-dynamic'

/** „Отпуски“ for admins and Офис (the admin layout lets only them in); the CEO approves here. */
export default async function LeavePage() {
  const user = await requireAuth()
  const ceo = isCeo(user)
  const { data, missing } = await leavePageData(user.id, ceo)
  return <LeaveBoard data={data} me={user.id} ceo={ceo} missing={missing} />
}
