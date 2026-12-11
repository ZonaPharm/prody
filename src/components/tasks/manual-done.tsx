'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { showNextStep } from '@/components/next-step/next-step'
import { afterTaskDone } from '@/lib/next-step/build'

/**
 * „Готово“ on a task the CEO gave directly (manual_tasks), with an optional
 * note for them („какво направих“). The card goes away; they get a notification.
 * It asks once more first (QA 05.12): a slip of the finger must not close it.
 */
export function ManualDone({ id, from, className }: { id: string; from?: string | null; className?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [sure, setSure] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function done() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/tasks/manual/${id}/done`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: note.trim() || null }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setError(json.error || 'Не мина. Опитайте пак.'); setSure(false) }
      else showNextStep(afterTaskDone({ from: from ?? null }))
      if (res.ok || res.status === 409) router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={cn('space-y-2', className)}>
      {open && (
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={2000}
          placeholder="Бележка (по желание): какво направихте"
          className="w-full rounded-lg border px-3 py-2 text-sm" aria-label="Бележка" />
      )}
      {sure ? (
        <div className="space-y-2 rounded-lg bg-emerald-50 p-3">
          <p className="text-sm font-medium text-emerald-900">Свършена ли е задачата? Ще изчезне от „Задачи“ и който я е дал ще получи известие.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="h-11 flex-1 gap-2 bg-emerald-700 hover:bg-emerald-800 sm:flex-none sm:px-5" disabled={busy} onClick={done}>
              <Check className="h-4 w-4" />Да, свършена е
            </Button>
            <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={() => setSure(false)}>Не още</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="h-11 flex-1 gap-2 sm:flex-none sm:px-5" disabled={busy} onClick={() => setSure(true)}>
            <Check className="h-4 w-4" />Готово
          </Button>
          {!open && <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={() => setOpen(true)}>Добави бележка</Button>}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
