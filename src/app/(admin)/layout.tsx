import { redirect } from 'next/navigation'
import { getEffectiveRole, requireAuth } from '@/lib/auth'
import { canSell, canWorkDeliveries, homePath, isCeo, rolesOf, rolesText } from '@/lib/roles'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { AdminLayoutClient } from './layout-client'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { countOpenProblems } from '@/lib/deliveries/work'
import { isGranted } from '@/lib/assistant/access'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { createAdminClient } from '@/lib/supabase/admin'
import { openCount } from '@/lib/inbox/queries'

export const dynamic = 'force-dynamic'

const navItems = [
  { href: '/dashboard', label: 'Табло' },
  { href: '/catalog', label: 'Каталог' },
  { href: '/sales', label: 'Продажби' },
  { href: '/reports', label: 'Отчети' },
  { href: '/inventory', label: 'Инвентаризация' },
  { href: '/requests', label: 'Заявки' },
  { href: '/leave', label: 'Отпуски' },
  { href: '/settings', label: 'Настройки' },
]

// "Доставки" sits between Инвентаризация and Заявки, only where the feature
// switch is on for this admin (see src/lib/deliveries/feature.ts).
const DELIVERIES_ITEM = { href: '/deliveries', label: 'Доставки' }
// "Задачи" right after "Табло", with the same switch.
const TASKS_ITEM = { href: '/tasks', label: 'Задачи' }
const AI_ITEM = { href: '/assistant', label: 'AI асистент' }
// „Развитие“ right after „Табло“, only for the CEO.
const CEO_ITEM = { href: '/ceo', label: 'Развитие' }
// „Срещи“ (video, our own Jitsi): only once JITSI_DOMAIN and JITSI_APP_SECRET are set.
const MEETINGS_ITEM = { href: '/meetings', label: 'Срещи' }
// „Документи“ (incoming documents by e-mail) right after „Развитие“, only for the
// CEO (Владимир, 2026-12-11), with the count of messages waiting for review.
const DOCUMENTS_ITEM = { href: '/documents', label: 'Документи' }

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAuth()
  const isAdmin = user.role === 'admin'
  if (isAdmin && (await getEffectiveRole(user)) !== 'admin') redirect('/record-sale')
  // Офис (not an admin) gets only Задачи and Доставки here; every other admin page
  // checks requireAdmin itself. Anyone else goes to their own start page.
  if (!isAdmin && !(canWorkDeliveries(user) && deliveriesEnabledFor(user.email))) redirect(homePath(user))

  const deliveries = deliveriesEnabledFor(user.email)
  // Open "Не е наред" signals: a red count beside "Доставки".
  // "Задачи" counts in the browser after the page is shown (src/components/tasks/waiting.tsx).
  const problems = deliveries ? await countOpenProblems(await createServerSupabaseClient()).catch(() => 0) : 0
  if (!isAdmin) {
    const officeItems = [
      TASKS_ITEM,
      { href: '/deliveries/labels', label: 'Етикетиране' },
      { href: '/deliveries/trips', label: 'Курсове' },
      { href: '/deliveries/low-stock', label: 'Ниски наличности' },
      ...(meetingsEnabled() ? [MEETINGS_ITEM] : []),
      ...(canSell(user) ? [{ href: '/record-sale', label: 'Каса' }] : []),
      { href: '/leave', label: 'Отпуски' },
    ]
    return (
      <AdminLayoutClient navItems={officeItems} userName={user.display_name || user.email} tasksOn
        roleLabel={rolesText(rolesOf(user))} switchRole={null}>
        {children}
      </AdminLayoutClient>
    )
  }

  const ceo = isCeo(user)
  const documents = ceo && deliveries
  const waitingDocs = documents ? await openCount(createAdminClient()).catch(() => 0) : 0
  const base = navItems.flatMap(item =>
    item.href === '/requests' && deliveries ? [{ ...DELIVERIES_ITEM, badge: problems }, item, ...(meetingsEnabled() ? [MEETINGS_ITEM] : [])]
    : item.href === '/requests' ? [item, ...(meetingsEnabled() ? [MEETINGS_ITEM] : [])]
    : item.href === '/dashboard' ? [item, ...(ceo ? [CEO_ITEM] : []), ...(documents ? [{ ...DOCUMENTS_ITEM, badge: waitingDocs }] : []), ...(deliveries ? [TASKS_ITEM] : [])]
    : [item])
  // "AI асистент" last, only for admins ticked in Настройки → AI.
  const items = (await isGranted(user.id).catch(() => false)) ? [...base, AI_ITEM] : base

  return (
    <AdminLayoutClient navItems={items} userName={user.display_name || user.email} tasksOn={deliveries}>
      {children}
    </AdminLayoutClient>
  )
}
