import { requireAdmin } from '@/lib/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { PageHeader, Empty, Hint } from '@/components/ui/text'
import { FiscalDayView } from '@/components/fiscal/fiscal-day'
import { fiscalDay, sofiaDay } from '@/lib/fiscal/documents'

export const dynamic = 'force-dynamic'

interface PageProps {
  searchParams: Promise<{ store?: string; date?: string }>
}

/**
 * Касови отчети: per store and day, the X/Z reports as the device printed them, what
 * Prody printed, and the card payments to compare with the terminal's day close.
 */
export default async function FiscalReportsPage({ searchParams }: PageProps) {
  await requireAdmin()
  const sp = await searchParams
  const admin = createAdminClient()
  const { data: devices } = await (admin.from('fiscal_devices') as any)
    .select('store_id, serial_number, store:stores(name)').eq('is_active', true)
  const stores = ((devices ?? []) as any[])
    .map(d => ({ id: d.store_id as string, name: (Array.isArray(d.store) ? d.store[0]?.name : d.store?.name) ?? '—', serial: d.serial_number as string }))
    .sort((a, b) => a.name.localeCompare(b.name, 'bg'))
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date! : sofiaDay(new Date())
  const store = stores.find(s => s.id === sp.store) ?? stores[0]
  const day = store ? await fiscalDay(admin as any, store.id, date) : null

  return (
    <div className="space-y-5">
      <PageHeader title="Касови отчети" intro="X и Z отчетите точно както ги е отпечатал касовият апарат, и плащанията с карта за деня." actions={<a href="/sales" className="inline-flex h-10 items-center rounded-md border bg-white px-3 text-sm hover:bg-slate-50">← Продажби</a>} />
      {stores.length === 0 ? (
        <Empty>Няма включен касов апарат в никой магазин.</Empty>
      ) : (
        <>
          <form className="flex flex-wrap items-end gap-2" method="get">
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Магазин</span>
              <select name="store" defaultValue={store?.id} className="h-10 rounded-md border bg-white px-3 text-sm">
                {stores.map(s => <option key={s.id} value={s.id}>{s.name} · {s.serial}</option>)}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-muted-foreground">Ден</span>
              <input type="date" name="date" defaultValue={date} className="h-10 rounded-md border bg-white px-3 text-sm" />
            </label>
            <button type="submit" className="h-10 rounded-md bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800">Покажи</button>
          </form>
          {day && <FiscalDayView day={day} />}
          <Hint small>Текстът на боновете и отчетите се сваля от касовия апарат, докато касата е отворена в магазина. Отчет, пуснат от бутоните на самия апарат, също се сваля.</Hint>
        </>
      )}
    </div>
  )
}
