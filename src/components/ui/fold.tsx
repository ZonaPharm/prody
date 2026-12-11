'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * A section that opens and closes by its title (QA 05.12: „Развитие“ was very
 * long). Each person's choice is remembered in this browser; without storage
 * it starts as `defaultOpen`.
 */
export function Fold({ id, title, count, hint, defaultOpen = false, className, onOpenChange, children }: {
  id: string
  title: ReactNode
  /** Shown small and grey after the title, also when closed ("3 след срока"). */
  count?: ReactNode
  /** One line under the title while closed: what is inside. */
  hint?: ReactNode
  defaultOpen?: boolean
  className?: string
  /** Told whenever the section is open or closed, also the remembered state on load. */
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}) {
  const key = `prody-fold:${id}`
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => {
    try {
      const v = localStorage.getItem(key)
      if (v === '1' || v === '0') setOpen(v === '1')
    } catch { /* no storage */ }
  }, [key])
  useEffect(() => { onOpenChange?.(open) }, [open, onOpenChange])
  const toggle = (next: boolean) => {
    setOpen(next)
    try { localStorage.setItem(key, next ? '1' : '0') } catch { /* no storage */ }
  }

  return (
    <details id={id} open={open} onToggle={e => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== open) toggle(o) }}
      className={cn('group scroll-mt-20 rounded-xl border bg-white', className)}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-3 py-2 sm:px-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {count != null && <span className="whitespace-nowrap text-sm text-slate-500">{count}</span>}
          </span>
          {hint && !open && <span className="block text-xs text-slate-500">{hint}</span>}
        </span>
        <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 border-t px-3 pb-4 pt-3 sm:px-4">{children}</div>
    </details>
  )
}
