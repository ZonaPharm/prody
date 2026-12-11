'use client'

import { X } from 'lucide-react'
import { euroBg, type ChangeShown } from '@/lib/pos/change'
import { cn } from '@/lib/utils'

/**
 * „Върнете 4,45 €“ in big letters after a cash sale where the seller tapped the
 * money the customer gave. It stays until the next product goes into the cart or
 * the seller taps „Готово“, so it can be read while counting the coins.
 */
export function ChangeBanner({ shown, onClose, className }: { shown: ChangeShown | null; onClose?: () => void; className?: string }) {
  if (!shown) return null
  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="change-banner"
      className={cn('rounded-xl border-2 border-blue-500 bg-blue-50 p-3 text-blue-950 shadow-lg', className)}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Върнете ресто</p>
          <p data-testid="change-amount" className="text-4xl font-extrabold leading-tight tabular-nums">{euroBg(shown.change)}</p>
          <p className="mt-0.5 text-sm tabular-nums text-blue-900/80">
            Дадени {euroBg(shown.given)} · Сметка {euroBg(shown.total)}
          </p>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Готово" className="rounded-md px-2 py-1 text-sm font-medium text-blue-900 hover:bg-blue-100">
            <span className="sr-only sm:not-sr-only">Готово</span>
            <X className="inline h-5 w-5 sm:hidden" />
          </button>
        )}
      </div>
    </section>
  )
}
