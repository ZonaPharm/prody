'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Loader2, RefreshCw } from 'lucide-react'

/** „Провери сега“: looks in the mailbox at once; the new documents are read right after. */
export function CheckNowButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  async function run() {
    setBusy(true); setText('')
    try {
      const res = await fetch('/api/inbox/check', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Проверката не мина')
      setText(data.fetched ? `Нови писма: ${data.fetched}.${data.more ? ' Има още: натиснете пак.' : ''}` : 'Няма нови писма.')
      router.refresh()
    } catch (e: any) {
      setText(e.message)
    }
    setBusy(false)
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button onClick={run} disabled={busy} variant="outline">
        {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Провери сега
      </Button>
      {text && <span className="text-sm text-slate-600" role="status">{text}</span>}
    </span>
  )
}

/** While documents are being read: refresh the page every few seconds. */
export function AutoRefresh({ every = 5000 }: { every?: number }) {
  const router = useRouter()
  useEffect(() => {
    const t = setInterval(() => router.refresh(), every)
    return () => clearInterval(t)
  }, [router, every])
  return null
}
