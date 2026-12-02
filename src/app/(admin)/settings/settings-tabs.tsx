'use client'

import { useState, type ReactNode } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type SettingsTab = { value: string; label: string }

/**
 * The sections of Настройки. On a phone nine tabs wrapped into three rows and
 * pushed the content down; there it is one list „Раздел: …“ instead. On a
 * bigger screen the tabs stay. The open section goes into the address
 * (?tab=users), so a reload or a shared link opens the same one.
 */
export function SettingsTabs({ tabs, initialTab, children }: { tabs: SettingsTab[]; initialTab: string; children: ReactNode }) {
  const [tab, setTab] = useState(initialTab)

  function open(value: string) {
    setTab(value)
    try {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', value)
      window.history.replaceState(null, '', url)
    } catch { /* the address is a convenience */ }
  }

  return (
    <Tabs value={tab} onValueChange={open}>
      <div className="mb-3 sm:hidden">
        <Select value={tab} onValueChange={open}>
          <SelectTrigger className="h-11 text-base font-medium" aria-label="Раздел">
            <span className="flex-1 text-left">
              <span className="mr-1.5 font-normal text-muted-foreground">Раздел:</span>
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectContent>
            {tabs.map(t => <SelectItem key={t.value} value={t.value} className="py-2.5 text-base">{t.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <TabsList className="mb-2 hidden h-auto flex-wrap gap-1 overflow-visible sm:inline-flex">
        {tabs.map(t => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}
      </TabsList>
      {children}
    </Tabs>
  )
}
