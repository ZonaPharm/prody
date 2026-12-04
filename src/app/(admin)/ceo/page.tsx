import { requireCeo } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { loadTasks } from '@/lib/deliveries/tasks-data'
import { hasRole } from '@/lib/roles'
import type { Task } from '@/lib/deliveries/tasks'
import { TaskCard } from '@/components/tasks/tasks-view'
import { TurnoverSection } from '@/components/reports/turnover-section'
import { PeriodBoard } from '@/components/ceo/period-board'
import { sofiaToday } from '@/lib/date-utils'
import { AdminsFiguresSwitch } from '@/components/ceo/admins-figures-switch'
import { adminsSeeFigures } from '@/lib/reports/figures-access'
import { Note, PageHeader, SectionTitle } from '@/components/ui/text'

export const dynamic = 'force-dynamic'

/**
 * „Развитие“ — only for the CEO (Владимир, 2026-12-02): at one glance what
 * waits or is not right, how the stores and the people do, profit and margin,
 * what sells where and what stagnates. Admins see the computed sales figures
 * only while the switch at the bottom lets them (lib/reports/figures-access).
 */
export default async function CeoPage() {
  const user = await requireCeo()

  // What waits now in the work (deliveries, labels, trips, problems): the same
  // cards as „Задачи“, only the ones that ask for something.
  let waiting: Task[] | null = null
  if (deliveriesEnabledFor(user.email)) {
    const { tasks } = await loadTasks(await createServerSupabaseClient(), createAdminClient(), {
      role: 'admin', userId: user.id, storeId: null, officeOnly: false, isDriver: hasRole(user, 'driver'), isCeo: true,
    }).catch(() => ({ tasks: [] as Task[] }))
    waiting = tasks.filter(t => t.tone !== 'coming')
  }
  const adminsSee = await adminsSeeFigures()
  const urgent = waiting?.filter(t => t.tone === 'problem' || t.tone === 'late') ?? []
  const rest = waiting?.filter(t => t.tone === 'do') ?? []

  return (
    <div className="space-y-8">
      <PageHeader title="Развитие" intro="С един поглед: какво чака, как вървят обектите и хората, печалбата и какво застоява. Вижда го само CEO." />

      {waiting && (
        <section className="space-y-3" aria-labelledby="ceo-waiting">
          <SectionTitle count={waiting.length ? `${urgent.length} спешни, ${rest.length} за вършене` : undefined}>
            <span id="ceo-waiting">Какво чака и не е наред</span>
          </SectionTitle>
          {waiting.length === 0 ? (
            <Note tone="success">Нищо не чака: доставките, етикетите и курсовете са в ред.</Note>
          ) : (
            <ul className="grid gap-3 lg:grid-cols-2">
              {[...urgent, ...rest].slice(0, 8).map(t => <TaskCard key={t.key} task={t} />)}
            </ul>
          )}
        </section>
      )}

      <PeriodBoard today={sofiaToday()} />

      <TurnoverSection withProfit title="Как се движат обектите" />

      <AdminsFiguresSwitch initial={adminsSee} />
    </div>
  )
}
