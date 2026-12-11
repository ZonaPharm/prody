'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Hand, UserCheck } from 'lucide-react'
import type { TaskClaim } from '@/lib/deliveries/tasks'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { showNextStep } from '@/components/next-step/next-step'
import { afterClaim } from '@/lib/next-step/build'

/**
 * „Поемам“ (Владимир, 2026-12-04): take a task on one's own name, so it is clear
 * who has it. Someone else may take it over (the first one is away); only who
 * has it can let it go, and only while it is open. The CEO sees on „Развитие“
 * who let it wait; past the deadline whoever has it is reminded every morning.
 */
/** A store acceptance on a name by the store rule, in words: „Твоя е: …“ or „За Таня: …“. */
export const AUTO_TEXT: Record<NonNullable<TaskClaim['auto']>, (who: string | null) => string> = {
  today: who => who ? `За ${who}: работи днес в магазина` : 'Твоя е: днес си в магазина',
  only: who => who ? `За ${who}: продавач на магазина` : 'Твоя е: продавач си на магазина',
  last: who => who ? `За ${who}: последно е работил в магазина` : 'Твоя е: последно ти си работил в магазина',
}

export function ClaimControl({ claim, me, task, className }: {
  claim: TaskClaim
  me: string
  /** The card, for „Какво следва“ once taken. */
  task?: { title: string; href: string | null; cta: string | null }
  className?: string
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mine = !!claim.by && claim.by === me
  const other = !!claim.by && !mine
  // Not taken, only on a name by the store rule (who works in the store): not let go.
  const auto = claim.auto ? AUTO_TEXT[claim.auto](mine ? null : claim.byName || '—') : null

  async function send(take: boolean) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/tasks/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: claim.kind, ref: claim.ref, take }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error || 'Не мина. Опитайте пак.')
      else if (take && task) showNextStep(afterClaim(task))
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('space-y-1', className)}>
      <div className="flex flex-wrap items-center gap-2">
        {auto ? (
          <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium',
            mine ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-800')}>
            <UserCheck className="h-4 w-4" />{auto}
          </span>
        ) : claim.by ? (
          <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-sm font-medium',
            mine ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-800')}>
            <UserCheck className="h-4 w-4" />Поета от {mine ? 'теб' : claim.byName || '—'}
          </span>
        ) : null}
        {mine && auto ? null : mine ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => send(false)}>Пусни</Button>
        ) : (
          <Button type="button" variant="outline" disabled={busy} onClick={() => send(true)}
            className={cn('h-11 gap-2', other ? '' : 'w-full sm:w-auto')}>
            <Hand className="h-4 w-4" />{other ? 'Поемам аз' : 'Поемам'}
          </Button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
