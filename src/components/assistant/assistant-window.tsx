'use client'

import { useEffect } from 'react'
import { AssistantChat } from './assistant-chat'
import { cn } from '@/lib/utils'

/**
 * The chat window opened from the „AI“ bubble (Владимир, 2026-12-07: "някъде
 * където не пречи, като балончета за чат"). On a computer it is a small window
 * beside the menu, over the page, which stays as it is underneath; on a phone it
 * covers the screen until it is closed. Once opened it stays mounted, so closing
 * and opening again keeps the conversation.
 */
export function AssistantWindow({ open, onClose, fullHref }: { open: boolean; onClose: () => void; fullHref: string }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return (
    <div
      role="dialog"
      aria-label="AI асистент"
      aria-hidden={!open}
      className={cn(
        'fixed z-[60] flex flex-col overflow-hidden bg-white',
        // Phone: the whole screen. Computer: a window next to the menu, bottom left.
        'inset-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
        'lg:inset-auto lg:bottom-4 lg:left-60 lg:h-[min(680px,calc(100dvh-2rem))] lg:w-[min(440px,calc(100vw-16rem))] lg:rounded-2xl lg:border lg:pb-0 lg:pt-0 lg:shadow-2xl',
        !open && 'hidden',
      )}
    >
      <AssistantChat compact onClose={onClose} fullHref={fullHref} />
    </div>
  )
}
