'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Tag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Meta, Note } from '@/components/ui/text'
import { formatMoney } from '@/lib/deliveries/format'

export type PackLabelRow = { rowId: string; name: string; units: number; newPrice: number | null }

/**
 * While packing a shipment: the new price labels Офис printed for this store and has
 * not sent yet. „Сложих ги в пратката“ marks them sent with this shipment; the store
 * then gets „Сменете етикетите“.
 */
export function PackPriceLabels({ shipmentId, storeName, rows }: { shipmentId: string; storeName: string; rows: PackLabelRow[] }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  if (!rows.length) return null
  if (done) return <Note tone="success">Новите етикети тръгват с тази пратка. {storeName} ще ги смени.</Note>

  async function put() {
    setBusy(true)
    setError(null)
    try {
      const r = await fetch('/api/price-changes/rows', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sent', row_ids: rows.map(x => x.rowId), shipment_id: shipmentId }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      setDone(true)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не се записа')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
      <p className="flex items-center gap-2 font-semibold"><Tag className="h-4 w-4" aria-hidden /> Сложете и новите етикети за {storeName}</p>
      <ul className="space-y-0.5 text-sm">
        {rows.map(r => <li key={r.rowId}>{r.name}: {r.units} бр. по {formatMoney(r.newPrice)}</li>)}
      </ul>
      <Meta>Отпечатани са след смяна на цената. Магазинът ги лепи върху старите.</Meta>
      {error && <Note tone="danger">{error}</Note>}
      <Button type="button" className="h-11" onClick={put} disabled={busy}>{busy ? 'Записва…' : 'Сложих ги в пратката'}</Button>
    </div>
  )
}
