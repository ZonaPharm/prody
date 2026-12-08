'use client'

import { AppShell, type ShellNavItem } from '@/components/layout/app-shell'

interface NavItem {
  href: string
  label: string
}

const SHORT: Record<string, string> = {
  '/record-sale': 'Продажба',
  '/my-sales': 'Продажби',
  '/my-requests': 'Заявки',
  '/my-shipments': 'Пратки',
  '/my-tasks': 'Задачи',
  '/my-leave': 'Отпуски',
  '/my-meetings': 'Срещи',
}

export function SellerLayoutClient({
  navItems,
  displayName,
  isAdminImpersonating,
  children,
  requestBadge,
  shipmentBadge,
  taskBadge,
  roleLabel,
  assistant = false,
}: {
  navItems: NavItem[]
  displayName: string
  isAdminImpersonating: boolean
  children: React.ReactNode
  requestBadge?: number
  shipmentBadge?: number
  /** Set when deliveries are on: the bell in the phone's top bar and the menu count. */
  taskBadge?: number
  /** The person's roles, e.g. "Продавач, Шофьор". */
  roleLabel?: string
  /** May use the AI assistant: the „AI“ bubble (app-shell). */
  assistant?: boolean
}) {
  const items: ShellNavItem[] = navItems.map(item => ({
    ...item,
    short: SHORT[item.href],
    ...(item.href === '/my-requests' ? { badge: requestBadge, badgeTone: 'blue' as const } : {}),
    ...(item.href === '/my-shipments' ? { badge: shipmentBadge, badgeTone: 'amber' as const } : {}),
    ...(item.href === '/my-tasks' ? { badge: taskBadge, badgeTone: 'blue' as const } : {}),
  }))

  return (
    <AppShell
      navItems={items}
      tabHrefs={items.slice(0, 4).map(i => i.href)}
      userName={displayName}
      roleLabel={isAdminImpersonating ? 'Админ, гледа като продавач' : (roleLabel || 'Продавач')}
      switchRole={isAdminImpersonating ? 'admin' : undefined}
      bell={taskBadge === undefined ? undefined : { href: '/my-tasks', count: taskBadge }}
      assistantHref={assistant ? '/my-assistant' : undefined}
    >
      {children}
    </AppShell>
  )
}
