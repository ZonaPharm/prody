'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Note } from '@/components/ui/text'
import type { StoreUnits } from '@/lib/products/clear-stock'
import { ClearStockDialog } from './clear-stock-dialog'

/**
 * On the product page. An inactive product that still holds units shows them in
 * red, with „Разчисти наличността“. Opened from elsewhere (?clear=1: the
 * catalogue's status button, „Редактирай“ → Статус, „Изтрий“) for an active one too.
 */
export function ClearStockPanel({ productId, productName, status, units, initialOpen }: {
  productId: string
  productName: string
  status: string
  units: StoreUnits[]
  initialOpen: boolean
}) {
  const [open, setOpen] = useState(initialOpen)
  const total = units.reduce((s, u) => s + u.qty, 0)
  const showNote = status !== 'active' && total > 0

  if (!showNote && !open) return null
  return (
    <>
      {showNote && (
        <Note tone="danger">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span>
              Продуктът е неактивен, но има <strong>{total} бр.</strong>: {units.map(u => `${u.name} ${u.qty}`).join(', ')}.
              Запишете какво е станало с тях.
            </span>
            <Button size="sm" variant="destructive" onClick={() => setOpen(true)} className="shrink-0">
              Разчисти наличността
            </Button>
          </div>
        </Note>
      )}
      <ClearStockDialog
        productId={productId}
        productName={productName}
        status={status}
        units={units}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  )
}
