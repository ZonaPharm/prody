'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Film, Loader2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { sizeText } from '@/lib/meetings/recordings'
import { sofiaDayOf, sofiaHHMM } from '@/lib/meetings/meetings'
import type { Recording } from '@/lib/meetings/data'

/**
 * Записи of one meeting: „Гледай“ asks Prody for a link that works a few hours
 * (only for who may watch) and plays it here. Admins can take one off the list.
 */
export function RecordingList({ recordings, canHide, openId }: { recordings: Recording[]; canHide: boolean; openId?: string }) {
  if (recordings.length === 0) return null
  return (
    <ul className="mt-3 space-y-2 sm:ml-14">
      {recordings.map((r, i) => (
        <RecordingRow key={r.id} r={r} n={recordings.length > 1 ? i + 1 : null} canHide={canHide} autoOpen={r.id === openId} />
      ))}
    </ul>
  )
}

function RecordingRow({ r, n, canHide, autoOpen }: { r: Recording; n: number | null; canHide: boolean; autoOpen: boolean }) {
  const router = useRouter()
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState(false)

  async function open() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/meetings/recordings/${r.id}`)
      const json = await res.json().catch(() => ({}))
      if (!res.ok) setError(json.error || 'Не успях да отворя записа.')
      else setUrl(json.url)
    } catch {
      setError('Няма връзка. Опитай пак.')
    } finally {
      setBusy(false)
    }
  }

  async function hide() {
    setBusy(true)
    try {
      const res = await fetch(`/api/meetings/recordings/${r.id}`, { method: 'DELETE' })
      if (res.ok) router.refresh()
      else setError((await res.json().catch(() => ({}))).error || 'Не мина.')
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }

  // From the notification „Записът е готов“: open it at once.
  useEffect(() => {
    if (!autoOpen) return
    const t = setTimeout(() => {
      document.getElementById(`rec-${r.id}`)?.scrollIntoView({ block: 'center' })
      void open()
    }, 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, r.id])

  return (
    <li id={`rec-${r.id}`} className="rounded-lg border bg-slate-50 p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Film className="h-4 w-4 shrink-0 text-slate-500" />
        <span className="min-w-0 flex-1 text-sm text-slate-800">
          Запис{n ? ` ${n}` : ''} · {sofiaDayOf(r.created_at).slice(8, 10)}.{sofiaDayOf(r.created_at).slice(5, 7)}, {sofiaHHMM(r.created_at)}
          {r.size_bytes ? <span className="text-slate-500"> · {sizeText(r.size_bytes)}</span> : null}
        </span>
        {!url && (
          <Button size="sm" onClick={open} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Play />}Гледай
          </Button>
        )}
        {canHide && !confirm && <Button size="sm" variant="ghost" onClick={() => setConfirm(true)} disabled={busy}>Махни</Button>}
        {canHide && confirm && (
          <>
            <Button size="sm" variant="destructive" onClick={hide} disabled={busy}>Да, махни</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>Не</Button>
          </>
        )}
      </div>
      {url && (
        <video src={url} controls autoPlay playsInline className="mt-2 aspect-video w-full rounded-md bg-black" />
      )}
      {error && <p className="mt-1 text-sm text-red-700" role="alert">{error}</p>}
    </li>
  )
}
