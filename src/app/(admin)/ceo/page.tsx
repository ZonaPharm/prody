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
import { Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { MorningBrief } from '@/components/ceo/morning-brief'
import { loadBrief } from '@/lib/ceo/brief-data'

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
      role: 'admin', userId: user.id, storeId: null, officeOnly: false, isDriver: hasRole(user, 'driver'),
    }).catch(() => ({ tasks: [] as Task[] }))
    waiting = tasks.filter(t => t.tone !== 'coming')
  }
  const [adminsSee, brief] = await Promise.all([
    adminsSeeFigures(),
    loadBrief(createAdminClient()).catch(e => {
      console.error('ceo brief failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return null
    }),
  ])
  // „Чака Вас“: what only the CEO decides (leave to approve) and what is wrong.
  const forYou = waiting?.filter(t => t.key.startsWith('leave-ask-') || t.tone === 'problem') ?? []
  const rest = waiting?.filter(t => !forYou.includes(t)) ?? []
  const day = new Date().toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia', weekday: 'long', day: 'numeric', month: 'long' })

  const forYouBlock = (
    <section className="space-y-2" aria-labelledby="ceo-for-you">
      <SectionTitle count={forYou.length ? `${forYou.length}` : undefined}><span id="ceo-for-you">Чака Вас</span></SectionTitle>
      {forYou.length === 0 ? (
        <Note tone="success">Нищо не чака Вашето решение.</Note>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">{forYou.map(t => <TaskCard key={t.key} task={t} />)}</ul>
      )}
    </section>
  )

  return (
    <div className="space-y-8">
      <PageHeader title="Развитие" intro="С един поглед: какво чака, какво закъснява и кой какво прави, как вървят обектите и хората, печалбата и какво застоява. Вижда го само CEO." />

      <section className="space-y-4 rounded-2xl border bg-slate-50/60 p-3 sm:p-5" aria-labelledby="ceo-brief">
        <div>
          <h2 id="ceo-brief" className="text-xl font-semibold text-slate-900">Сутрешен бриф</h2>
          <Meta className="first-letter:uppercase">{day}</Meta>
        </div>
        {brief ? <MorningBrief data={brief} waiting={forYouBlock} /> : (
          <>
            {forYouBlock}
            <Note tone="warn">Останалата част от брифа не се зареди. Опреснете страницата.</Note>
          </>
        )}
      </section>

      {waiting && rest.length > 0 && (
        <details className="group rounded-xl border bg-white">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-2 font-semibold text-slate-900">
            <span>Всички задачи в работата сега</span>
            <span className="text-sm font-normal text-slate-500">{rest.length}</span>
          </summary>
          <ul className="grid gap-3 p-3 lg:grid-cols-2">{rest.map(t => <TaskCard key={t.key} task={t} />)}</ul>
        </details>
      )}

      <PeriodBoard today={sofiaToday()} />

      <TurnoverSection withProfit title="Как се движат обектите" />

      <AdminsFiguresSwitch initial={adminsSee} />
    </div>
  )
}
