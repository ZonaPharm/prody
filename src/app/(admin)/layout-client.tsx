'use client'

import { AppShell, type ShellNavItem } from '@/components/layout/app-shell'
import { RequestsBadge } from '@/components/admin/requests-badge'

interface NavItem {
  href: string
  label: string
  badge?: number
}

// Phone tab bar: the four screens an admin opens most; the rest go under "Още".
const TABS_WITH_DELIVERIES = ['/dashboard', '/sales', '/catalog', '/deliveries']
const TABS = ['/dashboard', '/sales', '/catalog', '/requests']

export function AdminLayoutClient({
  navItems,
  userName,
  tasksOn,
  roleLabel = 'Администратор',
  switchRole = 'seller',
  children,
}: {
  navItems: NavItem[]
  userName: string
  /** Deliveries are on for this person: „Задачи“, the bell and the „Чака те“ strip. */
  tasksOn?: boolean
  /** Офис (not an admin) sees its own roles and has no "look as a seller" switch. */
  roleLabel?: string
  switchRole?: 'seller' | null
  children: React.ReactNode
}) {
  const items: ShellNavItem[] = navItems.map(item => ({
    ...item,
    badgeTone: item.href === '/tasks' || item.href === '/documents' ? 'blue' : 'red',
    badgeNode: item.href === '/requests' ? <RequestsBadge /> : undefined,
  }))
  const hasDeliveries = navItems.some(i => i.href === '/deliveries')
  const officeOnly = !navItems.some(i => i.href === '/dashboard')

  return (
    <AppShell
      navItems={items}
      tabHrefs={officeOnly ? navItems.filter(i => i.href !== '/leave').map(i => i.href) : hasDeliveries ? TABS_WITH_DELIVERIES : TABS}
      userName={userName}
      roleLabel={roleLabel}
      switchRole={switchRole ?? undefined}
      bell={tasksOn ? { href: '/tasks' } : undefined}
      waiting={tasksOn ? { area: 'admin', href: '/tasks' } : undefined}
    >
      {children}
    </AppShell>
  )
}
