'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { EyeOff, Loader2, Undo2 } from 'lucide-react'

/** „Скрий писмото“ (not a document, e.g. an advert) or bring it back. */
export function MessageActions({ id, status }: { id: string; status: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ignored = status === 'ignored'
  async function run() {
    setBusy(true); setError('')
    const res = await fetch(`/api/inbox/messages/${id}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: ignored ? 'restore' : 'ignore' }),
    })
    const data = await res.json().catch(() => ({}))
    setBusy(false)
    if (!res.ok) { setError(data.error || 'Не стана'); return }
    if (ignored) router.refresh(); else router.push('/deliveries/inbox')
  }
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant="outline" onClick={run} disabled={busy}>
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : ignored ? <Undo2 className="mr-2 h-4 w-4" /> : <EyeOff className="mr-2 h-4 w-4" />}
        {ignored ? 'Върни писмото' : 'Скрий писмото'}
      </Button>
      {error && <span className="text-sm text-red-700">{error}</span>}
    </span>
  )
}
