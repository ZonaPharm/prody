import Link from 'next/link'
import { cn } from '@/lib/utils'

/**
 * „Развитие“ in parts (Владимир, 2026-12-11: „подреден и не претрупан, но да
 * може да си намери необходимото“). Each tab is its own address (?v=) and the
 * page reads only what that tab shows. Add a part here and one branch in
 * app/(admin)/ceo/page.tsx.
 */
export const CEO_TABS = [
  { key: 'today', label: 'Днес' },
  { key: 'sales', label: 'Продажби' },
  { key: 'online', label: 'Онлайн магазин' },
  { key: 'team', label: 'Екип' },
  { key: 'settings', label: 'Настройки' },
] as const

export type CeoTab = (typeof CEO_TABS)[number]['key']

export function ceoTab(v: string | string[] | undefined): CeoTab {
  const s = Array.isArray(v) ? v[0] : v
  return CEO_TABS.find(t => t.key === s)?.key ?? 'today'
}

export const ceoTabHref = (key: CeoTab) => (key === 'today' ? '/ceo' : `/ceo?v=${key}`)

export function CeoTabs({ active }: { active: CeoTab }) {
  return (
    <nav aria-label="Части на „Развитие“"
      className="sticky top-14 z-20 -mx-4 overflow-x-auto border-b bg-slate-50/95 px-4 backdrop-blur lg:top-0 sm:mx-0 sm:rounded-xl sm:border sm:bg-white sm:px-1">
      <ul className="flex min-w-max gap-1 py-1">
        {CEO_TABS.map(t => (
          <li key={t.key}>
            <Link href={ceoTabHref(t.key)} aria-current={active === t.key ? 'page' : undefined}
              className={cn('flex h-10 items-center rounded-lg px-4 text-sm font-medium',
                active === t.key ? 'bg-primary text-primary-foreground' : 'text-slate-700 hover:bg-slate-100')}>
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
