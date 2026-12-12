import { requireAdmin } from '@/lib/auth'
import { isCeo } from '@/lib/roles'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { TabsContent } from '@/components/ui/tabs'
import { SettingsTabs, type SettingsTab } from './settings-tabs'
import { fetchAll } from '@/lib/fetch-all'
import { CategoriesManager } from './categories-manager'
import { StoresManager } from './stores-manager'
import { AiSettings } from './ai-settings'
import { AssistantAccess } from './assistant-access'
import { MinQtyManager } from './min-qty-manager'
import { EmailSettings } from './email-settings'
import { InboxSettings } from './inbox-settings'
import { UsersManager } from './users-manager'
import { AuditLogs } from './audit-logs'
import { AppErrors } from './app-errors'
import { DiscordSettings } from './discord-settings'
import { BackupSettings } from './backup-settings'
import { ExternalImages } from './external-images'
import { SuppliersManager } from './suppliers-manager'
import { FiscalDevicesManager } from './fiscal-devices-manager'
import { ShopStockSettings } from './shop-stock-settings'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'

export const dynamic = 'force-dynamic'

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireAdmin()
  // Links from other screens open the right tab, e.g. /settings?tab=users.
  const { tab } = await searchParams
  // Suppliers belong to the deliveries feature and show only where it is on.
  const deliveries = deliveriesEnabledFor(user.email)
  // Входящите документи по пощата: само CEO (Владимир, 2026-12-11).
  const inbox = deliveries && isCeo(user)
  // Open errors on the tab itself, so they are seen without opening it.
  // Before the app_errors migration this is simply null and the tab shows none.
  const { count: openErrors } = await (createAdminClient().from('app_errors') as any)
    .select('id', { count: 'exact', head: true })
    .is('resolved_at', null)

  const tabs: SettingsTab[] = [
    { value: 'categories', label: 'Категории' },
    { value: 'stores', label: 'Магазини' },
    { value: 'fiscal', label: 'Касови апарати' },
    ...(deliveries ? [{ value: 'suppliers', label: 'Доставчици' }] : []),
    { value: 'min-qty', label: 'Мин. количества' },
    { value: 'shop', label: 'Онлайн магазин' },
    { value: 'ai', label: 'AI' },
    { value: 'email', label: 'Имейл' },
    ...(inbox ? [{ value: 'inbox', label: 'Входящ мейл' }] : []),
    { value: 'users', label: 'Потребители' },
    { value: 'logs', label: 'Логове' },
    { value: 'errors', label: openErrors ? `Грешки (${openErrors})` : 'Грешки' },
    { value: 'alerts', label: 'Известия' },
    { value: 'backup', label: 'Бекъп' },
  ]
  const initialTab = tabs.some(t => t.value === tab) ? tab! : tabs[0].value
  const supabase = await createServerSupabaseClient()

  // All of them: one request stops at 1000 rows and the rest were missing.
  const products = await fetchAll<any>(() => (supabase.from('products') as any)
    .select('id, name, min_quantity')
    .eq('status', 'active')
    .order('name')
    .order('id'))

  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold mb-6">Настройки</h1>
      <SettingsTabs tabs={tabs} initialTab={initialTab}>
        <TabsContent value="categories">
          <CategoriesManager />
        </TabsContent>
        <TabsContent value="stores">
          <StoresManager />
        </TabsContent>
        <TabsContent value="fiscal">
          <FiscalDevicesManager />
        </TabsContent>
        {deliveries && (
          <TabsContent value="suppliers">
            <SuppliersManager />
          </TabsContent>
        )}
        <TabsContent value="min-qty">
          <MinQtyManager products={products || []} />
        </TabsContent>
        <TabsContent value="shop">
          <ShopStockSettings />
        </TabsContent>
        <TabsContent value="ai">
          <AiSettings />
          <AssistantAccess />
        </TabsContent>
        <TabsContent value="email">
          <EmailSettings />
        </TabsContent>
        {inbox && (
          <TabsContent value="inbox">
            <InboxSettings />
          </TabsContent>
        )}
        <TabsContent value="users">
          <UsersManager viewerIsCeo={isCeo(user)} />
        </TabsContent>
        <TabsContent value="logs">
          <AuditLogs />
        </TabsContent>
        <TabsContent value="errors">
          <AppErrors />
        </TabsContent>
        <TabsContent value="alerts">
          <DiscordSettings />
        </TabsContent>
        <TabsContent value="backup">
          <BackupSettings />
          <ExternalImages />
        </TabsContent>
      </SettingsTabs>
    </div>
  )
}
