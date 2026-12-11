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
import { sofiaDaysAgo, sofiaToday } from '@/lib/date-utils'
import { AdminsFiguresSwitch } from '@/components/ceo/admins-figures-switch'
import { adminsSeeFigures } from '@/lib/reports/figures-access'
import { Meta, Note, PageHeader } from '@/components/ui/text'
import { MorningBrief } from '@/components/ceo/morning-brief'
import { loadBrief } from '@/lib/ceo/brief-data'
import { PeopleBoard } from '@/components/ceo/people-board'
import { Fold } from '@/components/ui/fold'
import { CashYesterday } from '@/components/pos/cash-yesterday'
import { loadCashReport } from '@/lib/pos/cash-report-data'
import { SuggestionsSection } from '@/components/ceo/suggestions-section'
import { CeoTabs, ceoTab, type CeoTab } from '@/components/ceo/ceo-tabs'
import { ShopOrdersPanel } from '@/components/ceo/shop-orders'
import { ExpiryBox } from '@/components/ceo/expiry-box'
import { loadCeoExpiry, type CeoExpiryRow } from '@/lib/expiry/expiry-data'
import { OldPriceBox } from '@/components/ceo/old-price-box'
import { loadOldPrices } from '@/lib/price-changes/data'

export const dynamic = 'force-dynamic'

/**
 * „Развитие“ — only for the CEO (Владимир, 2026-12-02): at one glance what
 * waits or is not right, how the stores and the people do, profit and margin,
 * what sells where and what stagnates. Admins see the computed sales figures
 * only while the switch in „Настройки“ lets them (lib/reports/figures-access).
 * In tabs (?v=, components/ceo/ceo-tabs.tsx); each reads only its own part.
 */
export default async function CeoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireCeo()
  const tab = ceoTab((await searchParams).v)

  return (
    <div className="space-y-4">
      <PageHeader title="Развитие" intro="Какво чака днес, как вървят продажбите и екипът. Вижда го само CEO." />
      <CeoTabs active={tab} />
      <div className="space-y-6 pt-2">
        <CeoPart tab={tab} user={user} />
      </div>
    </div>
  )
}

async function CeoPart({ tab, user }: { tab: CeoTab; user: Awaited<ReturnType<typeof requireCeo>> }) {
  if (tab === 'sales') {
    return (
      <>
        <PeriodBoard today={sofiaToday()} view="sales" />
        <Fold id="ceo-turnover" title="Как се движат обектите" hint="Оборотът по дни, седмици и месеци до днес.">
          <TurnoverSection withProfit title="" />
        </Fold>
      </>
    )
  }
  if (tab === 'online') return <ShopOrdersPanel today={sofiaToday()} />
  if (tab === 'team') return <PeriodBoard today={sofiaToday()} view="team" />
  if (tab === 'settings') {
    const adminsSee = await adminsSeeFigures()
    return (
      <Fold id="ceo-admins" defaultOpen title="Какво виждат админите" count={adminsSee ? 'виждат продажбите' : 'не виждат продажбите'}>
        <AdminsFiguresSwitch initial={adminsSee} />
      </Fold>
    )
  }
  return <TodayPart user={user} />
}

/** „Днес“: the morning brief, the people board and what waits in the work. */
async function TodayPart({ user }: { user: Awaited<ReturnType<typeof requireCeo>> }) {
  // What waits now in the work (deliveries, labels, trips, problems): the same
  // cards as „Задачи“, only the ones that ask for something.
  let waiting: Task[] | null = null
  if (deliveriesEnabledFor(user.email)) {
    const { tasks } = await loadTasks(await createServerSupabaseClient(), createAdminClient(), {
      role: 'admin', userId: user.id, storeId: null, officeOnly: false, isDriver: hasRole(user, 'driver'), isCeo: true,
    }).catch(() => ({ tasks: [] as Task[] }))
    waiting = tasks.filter(t => t.tone !== 'coming')
  }
  const yesterday = sofiaDaysAgo(1)
  const [brief, cash, expiry, oldPrices] = await Promise.all([
    loadBrief(createAdminClient()).catch(e => {
      console.error('ceo brief failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return null
    }),
    // A failure here must not take the page down: the box is left out.
    loadCashReport(createAdminClient(), yesterday, yesterday, sofiaToday()).catch(e => {
      console.error('ceo cash yesterday failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return null
    }),
    loadCeoExpiry(createAdminClient(), sofiaToday()).catch((e): CeoExpiryRow[] | null => {
      console.error('ceo expiry failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return null
    }),
    // undefined = failed (the box says so), null = before the migration (no box).
    loadOldPrices(createAdminClient()).catch(e => {
      console.error('ceo old prices failed:', e instanceof Error ? e.message : JSON.stringify(e))
      return undefined
    }),
  ])
  // „Чака Вас“: what only the CEO decides (leave to approve) and what is wrong.
  const forYou = waiting?.filter(t => t.key.startsWith('leave-ask-') || t.tone === 'problem') ?? []
  const rest = waiting?.filter(t => !forYou.includes(t)) ?? []
  const day = new Date().toLocaleDateString('bg-BG', { timeZone: 'Europe/Sofia', weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <>
      <section className="space-y-3" aria-labelledby="ceo-brief">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <h2 id="ceo-brief" className="text-xl font-semibold text-slate-900">Сутрешен бриф</h2>
          <Meta className="first-letter:uppercase">{day}</Meta>
        </div>
        {brief ? <MorningBrief data={brief} waiting={forYou} /> : (
          <>
            {forYou.length > 0 && <ul className="grid gap-3 lg:grid-cols-2">{forYou.map(t => <TaskCard key={t.key} task={t} />)}</ul>}
            <Note tone="warn">Брифът не се зареди. Опреснете страницата.</Note>
          </>
        )}
      </section>

      <CashYesterday report={cash} />

      <SuggestionsSection />

      {brief && !brief.tasksError && (
        <Fold id="ceo-board" defaultOpen title="Табло по хора" count={`${brief.board.length + brief.manual.length} задачи · ${brief.free.length} свободни`}
          hint="Кой какво има на свое име и кой е свободен. Местенето дава задачата.">
          <PeopleBoard data={brief} />
        </Fold>
      )}

      {waiting && rest.length > 0 && (
        <details className="group rounded-xl border bg-white">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-4 py-2 font-semibold text-slate-900">
            <span>Всички задачи в работата сега</span>
            <span className="text-sm font-normal text-slate-500">{rest.length}</span>
          </summary>
          <ul className="grid gap-3 p-3 lg:grid-cols-2">{rest.map(t => <TaskCard key={t.key} task={t} />)}</ul>
        </details>
      )}

      <OldPriceBox data={oldPrices} />

      <ExpiryBox rows={expiry} />
    </>
  )
}
