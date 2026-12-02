'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Info, Loader2, Package } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, Note } from '@/components/ui/text'
import { getImageSrc } from '@/lib/images'
import type { ProductInfoSection } from '@/lib/products/info'
import { cn } from '@/lib/utils'

type InfoProduct = { id: string; name: string; price?: number | null; image_url?: string | null }

// One read per product while the page is open: opening the same „i“ again is instant.
const cache = new Map<string, ProductInfoSection[]>()

/**
 * The „i“ over a product picture: a tap (or a click) opens the product's
 * description in a small window. Put it inside a `relative` box that is not
 * itself a button. `children` goes at the bottom of the window (for example
 * „Добави в количката“).
 */
export function ProductInfoButton({ product, className, children }: {
  product: InfoProduct
  className?: string
  children?: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        data-testid="product-info"
        aria-label={`Описание: ${product.name}`}
        title="Описание на продукта"
        onClick={e => { e.stopPropagation(); e.preventDefault(); setOpen(true) }}
        className={cn(
          // A small 18 px dot that hides little of the picture; the ::after makes it
          // 34 px to tap, so a finger still hits it.
          'absolute z-10 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white/85 text-sky-700 shadow-sm ring-1 ring-black/5',
          "after:absolute after:-inset-2 after:content-['']",
          'hover:bg-white hover:text-sky-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500',
          className,
        )}
      >
        <Info className="h-3 w-3" strokeWidth={2.5} aria-hidden />
      </button>
      {open && <ProductInfoDialog product={product} onClose={() => setOpen(false)}>{children}</ProductInfoDialog>}
    </>
  )
}

function ProductInfoDialog({ product, onClose, children }: {
  product: InfoProduct
  onClose: () => void
  children?: (close: () => void) => ReactNode
}) {
  const [sections, setSections] = useState<ProductInfoSection[] | null>(cache.get(product.id) ?? null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (cache.has(product.id)) return
    let gone = false
    fetch(`/api/products/${product.id}/info`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { sections: ProductInfoSection[] }) => {
        cache.set(product.id, d.sections)
        if (!gone) setSections(d.sections)
      })
      .catch(() => { if (!gone) setFailed(true) })
    return () => { gone = true }
  }, [product.id])

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-md gap-3 rounded-lg p-4 sm:p-6">
        <DialogHeader className="flex-row items-start gap-3 space-y-0 pr-6 text-left">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-slate-100">
            {product.image_url
              ? <img src={getImageSrc(product.image_url)} alt="" className="h-full w-full object-cover" />
              : <Package className="h-7 w-7 text-slate-300" aria-hidden />}
          </div>
          <div className="min-w-0">
            <DialogTitle className="text-base leading-snug">{product.name}</DialogTitle>
            <DialogDescription className="mt-0.5 tabular-nums">
              {product.price != null ? `${product.price.toFixed(2)} €` : 'Описание на продукта'}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="-mx-1 overflow-y-auto px-1" data-testid="product-info-text">
          {failed ? (
            <Note tone="warn">Описанието не можа да се зареди. Проверете връзката и опитайте пак.</Note>
          ) : sections === null ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Зарежда се…
            </p>
          ) : sections.length === 0 ? (
            <Empty>Още няма описание за този продукт.</Empty>
          ) : (
            <div className="space-y-4">
              {sections.map(s => (
                <section key={s.title}>
                  <h3 className="text-sm font-semibold text-slate-900">{s.title}</h3>
                  <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-slate-700">{s.text}</p>
                </section>
              ))}
            </div>
          )}
        </div>

        {children && <div className="pt-1">{children(onClose)}</div>}
      </DialogContent>
    </Dialog>
  )
}
