import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { canSeeFigures } from '@/lib/reports/figures-access'
import { sofiaDaysAgo, sofiaToday } from '@/lib/date-utils'
import { loadCashReport } from '@/lib/pos/cash-report-data'
import { CashReportView } from '@/components/pos/cash-report-view'
import { Hint, PageHeader } from '@/components/ui/text'

export const dynamic = 'force-dynamic'

interface PageProps {
  searchParams: Promise<{ from?: string; to?: string }>
}

const DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Каса по дни: what the sellers counted in each store's drawer at the end of the
 * day against what Prody expected, the card against the terminal, and the days
 * nobody closed the till. The CEO (and admins while the CEO lets them see figures).
 */
export default async function CashClosesPage({ searchParams }: PageProps) {
  const user = await requireAdmin()
  if (!(await canSeeFigures(user))) redirect('/dashboard')
  const sp = await searchParams
  const today = sofiaToday()
  const to = DATE.test(sp.to ?? '') ? sp.to! : today
  const from = DATE.test(sp.from ?? '') && sp.from! <= to ? sp.from! : sofiaDaysAgo(13)
  const report = await loadCashReport(createAdminClient(), from, to, today)

  return (
    <div className="space-y-5">
      <PageHeader
        title="Каса по дни"
        intro="Колко са преброили продавачите в касата в края на деня и колко трябваше да има. Червено = липсват пари, жълто = има повече."
        actions={<a href="/sales" className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm hover:bg-slate-50">← Продажби</a>}
      />
      <form className="flex flex-wrap items-end gap-2" method="get">
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">От</span>
          <input type="date" name="from" defaultValue={from} className="h-10 rounded-md border bg-white px-3 text-sm" />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-muted-foreground">До</span>
          <input type="date" name="to" defaultValue={to} className="h-10 rounded-md border bg-white px-3 text-sm" />
        </label>
        <button type="submit" className="h-10 rounded-md bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800">Покажи</button>
      </form>
      <CashReportView rows={report.rows} summary={report.summary} names={Object.fromEntries(report.names)} />
      <Hint small>
        Продавачът брои, без да вижда колко трябва да има, и вижда само разликата. Ако преброи пак, важи последното броене; всички се пазят.
        „Трябва“ = разменни сутринта (или внесените с касовия апарат) + продажби в брой − върнати пари − изнесени.
      </Hint>
    </div>
  )
}
