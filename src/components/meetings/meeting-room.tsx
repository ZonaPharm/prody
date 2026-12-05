'use client'

import { useEffect, useRef, useState } from 'react'
import { ExternalLink, Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * The meeting itself: our Jitsi inside Prody, full screen, on phone and computer.
 * The token from /api/meetings/join opens only this one room. Jitsi's own buttons
 * do the rest (camera, microphone, „Сподели екрана“ for presentations, chat).
 */

export type RoomTicket = { domain: string; room: string; subject: string; jwt: string; name: string; url: string; moderator?: boolean; record?: boolean }

declare global {
  interface Window {
    JitsiMeetExternalAPI?: new (domain: string, options: Record<string, unknown>) => {
      addListener: (event: string, fn: (...args: unknown[]) => void) => void
      executeCommand: (command: string, ...args: unknown[]) => void
      dispose: () => void
    }
  }
}

const scripts = new Map<string, Promise<void>>()

function loadScript(domain: string): Promise<void> {
  if (window.JitsiMeetExternalAPI) return Promise.resolve()
  const src = `https://${domain}/external_api.js`
  let p = scripts.get(src)
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script')
      s.src = src
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => {
        scripts.delete(src)
        reject(new Error('script'))
      }
      document.head.appendChild(s)
    })
    scripts.set(src, p)
  }
  return p
}

export function MeetingRoom({ ticket, onClose, tip }: { ticket: RoomTicket; onClose: () => void; tip?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    let api: { dispose: () => void } | null = null
    let gone = false
    loadScript(ticket.domain)
      .then(() => {
        if (gone || !box.current || !window.JitsiMeetExternalAPI) return
        const a = new window.JitsiMeetExternalAPI(ticket.domain, {
          roomName: ticket.room,
          jwt: ticket.jwt,
          parentNode: box.current,
          width: '100%',
          height: '100%',
          lang: 'bg',
          userInfo: { displayName: ticket.name },
          configOverwrite: {
            subject: ticket.subject,
            // Stay in the browser on a phone, no "download the app" page.
            disableDeepLinking: true,
            prejoinConfig: { enabled: true },
            startWithAudioMuted: true,
            hideConferenceSubject: false,
          },
          interfaceConfigOverwrite: {
            MOBILE_APP_PROMO: false,
            SHOW_JITSI_WATERMARK: false,
          },
        })
        a.addListener('readyToClose', () => onClose())
        a.addListener('videoConferenceJoined', () => {
          setState('ready')
          // „Запиши“ on the meeting: the admin who enters starts the recording (Jibri).
          if (ticket.record && ticket.moderator) a.executeCommand('startRecording', { mode: 'file' })
        })
        api = a
        setState('ready')
      })
      .catch(() => !gone && setState('error'))
    return () => {
      gone = true
      api?.dispose()
    }
    // One room per ticket; onClose only closes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticket.domain, ticket.room, ticket.jwt, ticket.record, ticket.moderator])

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-950" role="dialog" aria-label={`Среща: ${ticket.subject}`}>
      <div className="flex items-center gap-2 px-3 py-2 text-white">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{ticket.subject}</p>
        {/* If the browser will not give camera or screen inside Prody: the same room in a tab of its own. */}
        <Button size="sm" variant="ghost" className="text-white hover:bg-white/10 hover:text-white" asChild>
          <a href={ticket.url} target="_blank" rel="noopener noreferrer" onClick={onClose}>
            <ExternalLink />Нов прозорец
          </a>
        </Button>
        <Button size="sm" variant="secondary" onClick={onClose}>
          <X />Излез
        </Button>
      </div>
      {tip && <p className="bg-amber-100 px-3 py-2 text-sm text-amber-950">{tip}</p>}
      {ticket.record && ticket.moderator && (
        <p className="bg-red-50 px-3 py-2 text-sm text-red-900">
          Тази среща се записва: записът тръгва сам, щом влезеш. Ако не тръгне — „…“ → „Запиши“ → „Започни“.
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        <div ref={box} className="absolute inset-0" />
        {state === 'loading' && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-slate-200">
            <Loader2 className="h-5 w-5 animate-spin" />Влизане в срещата…
          </div>
        )}
        {state === 'error' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-slate-200">
            <p>Сървърът за срещи не отговаря. Опитай пак след малко или кажи на администратора.</p>
            <Button variant="secondary" onClick={onClose}>Затвори</Button>
          </div>
        )}
      </div>
    </div>
  )
}
