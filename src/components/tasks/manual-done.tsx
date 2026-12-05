'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * „Готово“ on a task the CEO gave directly (manual_tasks), with an optional
 * note for them („какво направих“). The card goes away; they get a notification.
 */
export function ManualDone({ id, className }: { id: string; className?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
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
      if (!res.ok) setError(json.error || 'Не мина. Опитайте пак.')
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
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="h-11 flex-1 gap-2 sm:flex-none sm:px-5" disabled={busy} onClick={done}>
          <Check className="h-4 w-4" />Готово
        </Button>
        {!open && <Button type="button" variant="ghost" className="h-11" disabled={busy} onClick={() => setOpen(true)}>Добави бележка</Button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>
  )
}
