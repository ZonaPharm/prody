import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { sofiaToday } from '@/lib/date-utils'
import { getLeavePeople, loadLeave, type LeaveData } from './data'

/** The data of „Отпуски“; before the migration an empty board that says so. */
export async function leavePageData(userId: string, ceo: boolean): Promise<{ data: LeaveData; missing: boolean }> {
  const admin = createAdminClient()
  try {
    return { data: await loadLeave(admin, userId, ceo), missing: false }
  } catch (e) {
    if (!isMissingDbObject(e)) throw e
    const people = await getLeavePeople(admin).catch(() => [])
    return { data: { today: sofiaToday(), people, leaves: [], links: [], busy: [], allowances: [] }, missing: true }
  }
}
