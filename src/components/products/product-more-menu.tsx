'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useFormStatus } from 'react-dom'
import { Loader2, MoreHorizontal, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

/**
 * „⋯“ next to „Назад“ on the product page. „Изтрий“ lives here and not next to
 * „Редактирай“, so it is not pressed by mistake, and it asks first.
 */
export function ProductMoreMenu({ productId, productName, deleteAction, stockUnits = 0 }: {
  productId: string
  productName: string
  deleteAction: (formData: FormData) => Promise<void>
  /** Units in the stores: while there are any the product is not deleted. */
  stockUnits?: number
}) {
  const [confirmOpen, setConfirmOpen] = useState(false)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Още действия">
            <MoreHorizontal className="h-5 w-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            className="text-red-700 focus:bg-red-50 focus:text-red-800"
            onSelect={() => setConfirmOpen(true)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Изтрий продукта
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        {stockUnits > 0 ? (
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>„{productName}“ още има {stockUnits} бр.</DialogTitle>
            <DialogDescription>
              Продукт с наличност не се изтрива. Първо запишете какво е станало с бройките:
              преместете ги към друг продукт или ги отпишете с причина.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
              Отказ
            </Button>
            <Button asChild onClick={() => setConfirmOpen(false)}>
              <Link href={`/catalog/${productId}?clear=1`}>Разчисти наличността</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
        ) : (
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Да изтрия ли „{productName}“?</DialogTitle>
            <DialogDescription>
              Изтриват се продуктът и снимките му. Това не може да се върне.
              Продукт с продажби, заявки или доставки не се изтрива: сменете статуса му на „Неактивен“.
            </DialogDescription>
          </DialogHeader>
          <form action={deleteAction}>
            <input type="hidden" name="id" value={productId} />
            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={() => setConfirmOpen(false)}>
                Отказ
              </Button>
              <DeleteSubmit />
            </DialogFooter>
          </form>
        </DialogContent>
        )}
      </Dialog>
    </>
  )
}

function DeleteSubmit() {
  const { pending } = useFormStatus()
  return (
    <Button type="submit" variant="destructive" disabled={pending}>
      {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
      Изтрий
    </Button>
  )
}
