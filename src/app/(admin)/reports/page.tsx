import { requireAdmin } from '@/lib/auth'
import { canSeeFigures } from '@/lib/reports/figures-access'
import { ReportsClient } from './reports-client'

export const dynamic = 'force-dynamic'

export default async function ReportsPage() {
  const user = await requireAdmin()
  return <ReportsClient ceo={await canSeeFigures(user)} />
}
