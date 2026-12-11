'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { PackagePlus } from 'lucide-react'
import ProductForm from '@/components/products/product-form'
import type { DeliveryProduct } from '@/lib/deliveries/products'
import { newProductTexts, type NewProductTarget } from '@/lib/products/new-product'

type Option = { id: string; name: string }

/**
 * "Нов продукт" without leaving the delivery or the order to a supplier: the
 * same form as Каталог → Нов продукт (all fields, photos, label, website), so
 * nothing has to be filled in twice. Once saved, the product becomes the next
 * line; its stock comes with the delivery, so the form has no stock field.
 */
export function NewProductDialog({
  categories,
  supplierName,
  onCreated,
  disabled,
  target = 'delivery',
  openFor = null,
}: {
  categories: Option[]
  /** The delivery's or the order's supplier, to fill in "Източник". */
  supplierName: string | null
  /** quantity: the "Наличност (бр.)" typed in the form, for the line. */
  onCreated: (p: DeliveryProduct, quantity: number | null) => void
  disabled?: boolean
  /** Where the product goes: a delivery (default) or an order to a supplier. */
  target?: NewProductTarget
  /** Opens the window with this factory barcode filled in (a scanned code no product has); `at` makes each ask new. */
  openFor?: { barcode: string; at: number } | null
}) {
  const texts = newProductTexts(target)
  const [open, setOpen] = useState(false)
  // A new form every time the window opens, so nothing is left from the last product.
  const [formKey, setFormKey] = useState(0)
  const [error, setError] = useState('')
  const [barcode, setBarcode] = useState('')

  useEffect(() => {
    if (!openFor || disabled) return
    setError('')
    setBarcode(openFor.barcode)
    setFormKey(k => k + 1)
    setOpen(true)
  }, [openFor, disabled])

  async function saved(productId: string, quantity: number | null) {
    setError('')
    try {
      const res = await fetch(`/api/deliveries/products/${productId}`)
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Продуктът е създаден, но не се добави')
      onCreated(data, quantity)
      setOpen(false)
    } catch (err: any) {
      // The product is saved: say so and how to add it, rather than lose it.
      setError(`${err.message}. Потърсете го по име и го изберете.`)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => { setError(''); setBarcode(''); setFormKey(k => k + 1); setOpen(true) }}
        disabled={disabled}
      >
        <PackagePlus className="mr-2 h-4 w-4" />Нов продукт
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          data-testid="delivery-new-product"
          className="h-[100dvh] max-h-[100dvh] max-w-none gap-3 p-4 sm:h-auto sm:max-h-[92dvh] sm:max-w-3xl sm:p-6"
          // A long form: a click beside the window must not throw away what was typed.
          onInteractOutside={e => e.preventDefault()}
        >
          <DialogHeader className="pr-6 text-left">
            <DialogTitle>Нов продукт</DialogTitle>
            <DialogDescription>
              {texts.intro}
            </DialogDescription>
          </DialogHeader>
          <div className="-mx-4 -mb-4 min-h-0 overflow-y-auto px-4 sm:-mx-6 sm:-mb-6 sm:px-6">
            {error ? (
              // Saved but not added: no form to save it a second time.
              <div className="space-y-4 pb-6">
                <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>Затвори</Button>
              </div>
            ) : <ProductForm
              key={formKey}
              categories={categories}
              inDelivery={{
                target,
                defaultSource: supplierName ?? undefined,
                onSaved: saved,
                onCancel: () => setOpen(false),
                initialBarcode: barcode || undefined,
              }}
            />}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
