// src/app/(seller)/layout.tsx

import { requireAuth, getEffectiveRole } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { SellerLayoutClient } from './layout-client'
import { deliveriesActive } from '@/lib/deliveries/feature'
import { countWaitingShipments } from '@/lib/deliveries/work'
import { staleCutoff } from '@/lib/requests/my-list'
import { createAdminClient } from '@/lib/supabase/admin'
import { taskBadge } from '@/lib/deliveries/tasks-data'
import { canSell, canWorkDeliveries, rolesOf, rolesText } from '@/lib/roles'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { meetingsEnabled } from '@/lib/meetings/jitsi'
import { mayOpenAssistant } from '@/lib/assistant/access'

export const dynamic = 'force-dynamic'

const navItems = [
  { href: '/record-sale', label: 'Запиши продажба' },
  { href: '/my-sales', label: 'Моите продажби' },
  { href: '/my-requests', label: 'Заявки' },
]

export default async function SellerLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAuth()
  const effectiveRole = await getEffectiveRole(user)
  const supabase = await createServerSupabaseClient()

  // Count requests waiting for seller confirmation (delivered)
  let requestBadge = 0
  try {
    const { count } = await (supabase.from('stock_requests') as any)
      .select('*', { count: 'exact', head: true })
      .eq('requested_by', user.id)
      .eq('status', 'delivered')
      // Only recent ones: requests left „Доставена“ since the switch to Пратки
      // kept the dot on for good (src/lib/requests/my-list.ts).
      .gte('delivered_at', staleCutoff())
    requestBadge = count || 0
  } catch {}

  // "Пратки": shipments from Офис for this store, while deliveries are on
  // anywhere (src/lib/deliveries/feature.ts). The badge counts those waiting
  // for the store's checklist.
  const shipmentsOn = deliveriesActive()
  let shipmentBadge = 0
  let taskCount = 0
  if (shipmentsOn) {
    ;[shipmentBadge, taskCount] = await Promise.all([
      countWaitingShipments(supabase, user.store_id).catch(() => 0),
      // "Задачи": new notifications and the trips this person drives; shipments
      // to accept are counted on "Пратки" and added here too.
      taskBadge(supabase, createAdminClient(), { role: 'seller', userId: user.id, storeId: user.store_id ?? null }).catch(() => 0),
    ])
  }
  const isAdminImpersonating = user.role === 'admin' && effectiveRole === 'seller'
  // „AI асистент“: ticked in Настройки → AI, with „AI асистент за служителите“ on. Not while an admin looks as a seller.
  const assistant = !isAdminImpersonating && (await mayOpenAssistant(user))
  const sells = canSell(user)
  const base = sells ? navItems : []
  const items = [
    ...(shipmentsOn
      ? [...base, ...(sells ? [{ href: '/my-shipments', label: 'Пратки' }] : []), { href: '/my-tasks', label: 'Задачи' }]
      : base),
    // Офис + Продавач (e.g. sells in Офис and prepares the goods): a way to Доставки.
    ...(user.role !== 'admin' && canWorkDeliveries(user) && deliveriesEnabledFor(user.email)
      ? [{ href: '/deliveries', label: 'Доставки' }] : []),
    // Отпуски: everybody asks for leave and sees who is off.
    { href: '/my-leave', label: 'Отпуски' },
    // „Срещи“ (video): only once our Jitsi is set up (src/lib/meetings/jitsi.ts).
    ...(meetingsEnabled() ? [{ href: '/my-meetings', label: 'Срещи' }] : []),
    ...(assistant ? [{ href: '/my-assistant', label: 'AI асистент' }] : []),
  ]

  return (
    <SellerLayoutClient
      navItems={items}
      displayName={user.display_name}
      isAdminImpersonating={isAdminImpersonating}
      roleLabel={isAdminImpersonating ? undefined : rolesText(rolesOf(user))}
      requestBadge={requestBadge}
      shipmentBadge={shipmentBadge}
      taskBadge={shipmentsOn ? taskCount + shipmentBadge : undefined}
    >
      {children}
    </SellerLayoutClient>
  )
}
