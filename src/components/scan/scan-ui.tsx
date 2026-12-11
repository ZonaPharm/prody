'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, ScanBarcode, XCircle, AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RepeatGuard } from '@/lib/barcodes/scanner'
import { CAMERA_FORMATS, ZXING_WASM_FILE } from '@/lib/barcodes/camera'
import { cn } from '@/lib/utils'
import { playScanTone, type ScanTone } from './feedback'

// ---------------------------------------------------------------------------
// The big notice after a scan
// ---------------------------------------------------------------------------

export type ScanNotice = { tone: ScanTone; title: string; detail?: string; at: number }

/**
 * The answer to the last scan: a sound at once, and a notice across the top of
 * the screen. Green goes away by itself; red stays until the next scan or a tap,
 * so a wrong product cannot slip by unseen.
 */
export function useScanNotice() {
  const [notice, setNotice] = useState<ScanNotice | null>(null)
  const show = useCallback((tone: ScanTone, title: string, detail?: string, opts: { silent?: boolean } = {}) => {
    if (!opts.silent) playScanTone(tone)
    setNotice({ tone, title, detail, at: Date.now() })
  }, [])
  const clear = useCallback(() => setNotice(null), [])
  useEffect(() => {
    if (!notice || notice.tone === 'error' || notice.tone === 'warn') return
    const t = setTimeout(() => setNotice(n => (n?.at === notice.at ? null : n)), 2200)
    return () => clearTimeout(t)
  }, [notice])
  return { notice, show, clear }
}

const NOTICE_STYLE: Record<ScanTone, string> = {
  ok: 'border-emerald-600 bg-emerald-600 text-white',
  done: 'border-emerald-700 bg-emerald-700 text-white',
  warn: 'border-amber-500 bg-amber-100 text-amber-950',
  error: 'border-red-700 bg-red-600 text-white',
}

export function ScanNoticeBanner({ notice, onClose, className }: { notice: ScanNotice | null; onClose: () => void; className?: string }) {
  if (!notice) return null
  const Icon = notice.tone === 'error' ? XCircle : notice.tone === 'warn' ? AlertTriangle : CheckCircle2
  return (
    <div
      key={notice.at}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      data-testid="scan-notice"
      data-tone={notice.tone}
      onClick={onClose}
      className={cn(
        'pointer-events-auto fixed inset-x-2 top-2 z-[60] mx-auto flex max-w-xl cursor-pointer items-start gap-3 rounded-xl border-2 px-4 py-3 shadow-xl',
        notice.tone === 'error' && 'animate-scan-shake',
        NOTICE_STYLE[notice.tone],
        className,
      )}
    >
      <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-base font-bold leading-snug sm:text-lg">{notice.title}</p>
        {notice.detail && <p className="mt-0.5 text-sm leading-snug opacity-95">{notice.detail}</p>}
      </div>
      {(notice.tone === 'error' || notice.tone === 'warn') && <span className="shrink-0 text-xs opacity-80">Затвори</span>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Phone camera
// ---------------------------------------------------------------------------

const FORMATS: string[] = [...CAMERA_FORMATS]

type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> }

/**
 * Chrome on Android reads barcodes itself; an iPhone and most computers do not,
 * so the same reader is loaded from our own server (ZXing in WebAssembly, no
 * outside service).
 */
async function makeDetector(): Promise<Detector> {
  const Native = (globalThis as any).BarcodeDetector
  if (Native?.getSupportedFormats) {
    try {
      const supported: string[] = await Native.getSupportedFormats()
      const formats = FORMATS.filter(f => supported.includes(f))
      if (formats.includes('ean_13')) return new Native({ formats })
    } catch { /* fall back below */ }
  }
  const mod = await import('barcode-detector/ponyfill')
  mod.prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? ZXING_WASM_FILE : prefix + path) },
  })
  return new mod.BarcodeDetector({ formats: FORMATS as any })
}

function cameraError(e: any): string {
  const name = e?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Няма разрешение за камерата. Разрешете я от иконата до адреса и опитайте пак.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Не е намерена камера на това устройство.'
  if (name === 'NotReadableError') return 'Камерата се ползва от друго приложение. Затворете го и опитайте пак.'
  return 'Камерата не тръгна. Опитайте пак или използвайте баркод четеца.'
}

/**
 * "Камера": the phone's back camera reads barcodes one after another until
 * "Готово". The same code counts again only after it left the picture (the
 * next box), so a still hand does not count it many times. The answer to each
 * scan (sound, green or red) shows on top, over the picture.
 */
export function CameraScanButton({ onScan, notice, onCloseNotice, label = 'Камера', className, size = 'sm', variant = 'outline' }: {
  onScan: (code: string) => void
  notice?: ScanNotice | null
  onCloseNotice?: () => void
  label?: string
  className?: string
  size?: 'sm' | 'default' | 'icon'
  variant?: 'outline' | 'default' | 'secondary' | 'ghost'
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant={variant} size={size} className={className} onClick={() => setOpen(true)} aria-label="Сканирай с камерата">
        <Camera className={cn('h-4 w-4', size !== 'icon' && label && 'mr-1.5')} />{size !== 'icon' && label}
      </Button>
      {open && <CameraDialog onScan={onScan} notice={notice ?? null} onCloseNotice={onCloseNotice} onClose={() => setOpen(false)} />}
    </>
  )
}

function CameraDialog({ onScan, notice, onCloseNotice, onClose }: {
  onScan: (code: string) => void
  notice: ScanNotice | null
  onCloseNotice?: () => void
  onClose: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const onScanRef = useRef(onScan)
  useLayoutEffect(() => { onScanRef.current = onScan })
  const [state, setState] = useState<'starting' | 'running' | 'error'>('starting')
  const [error, setError] = useState('')

  useEffect(() => {
    let stream: MediaStream | null = null
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const guard = new RepeatGuard()

    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera'), { name: 'NotFoundError' })
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (stopped) return
        const v = video.current!
        v.srcObject = stream
        await v.play()
        const detector = await makeDetector()
        if (stopped) return
        setState('running')
        const tick = async () => {
          if (stopped) return
          try {
            if (v.readyState >= 2) {
              const found = await detector.detect(v)
              const code = found[0]?.rawValue?.trim()
              if (code && guard.seen(code, performance.now())) onScanRef.current(code)
            }
          } catch { /* a bad frame: try the next one */ }
          timer = setTimeout(tick, 120)
        }
        tick()
      } catch (e) {
        if (!stopped) { setState('error'); setError(cameraError(e)) }
      }
    })()

    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [])

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-w-md gap-3 p-4">
        <DialogHeader><DialogTitle>Сканиране с камерата</DialogTitle></DialogHeader>
        <div className="relative overflow-hidden rounded-lg bg-black" style={{ aspectRatio: '4 / 3' }}>
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video ref={video} className="h-full w-full object-cover" playsInline muted />
          {state === 'running' && (
            <div className="pointer-events-none absolute inset-x-6 top-1/2 h-24 -translate-y-1/2 rounded-md border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]">
              <div className="absolute inset-x-2 top-1/2 h-0.5 bg-red-500/80" />
            </div>
          )}
          {state === 'starting' && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-white">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />Камерата тръгва…
            </div>
          )}
          {notice && (
            <button
              type="button"
              onClick={onCloseNotice}
              data-testid="camera-notice"
              className={cn('absolute inset-x-2 bottom-2 rounded-lg border-2 px-3 py-2 text-left text-sm font-semibold', NOTICE_STYLE[notice.tone])}
            >
              {notice.title}
              {notice.detail && <span className="block text-xs font-normal opacity-95">{notice.detail}</span>}
            </button>
          )}
        </div>
        {state === 'error'
          ? <p className="text-sm text-red-700">{error}</p>
          : <p className="text-sm text-slate-600">Насочете баркода в рамката. Всяка бройка: махнете и покажете отново.</p>}
        <Button type="button" onClick={onClose}>Готово</Button>
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// The strip above a list that is counted by scanning
// ---------------------------------------------------------------------------

/**
 * Says that the list can be scanned, offers the camera and shows how far the
 * count is: "Сканирани 34 от 50 бр."
 */
export function ScanBar({ onScan, notice, onCloseNotice, progress, hint = 'Сканирайте продуктите с баркод четеца или с камерата.', className }: {
  onScan: (code: string) => void
  notice: ScanNotice | null
  onCloseNotice: () => void
  progress?: { counted: number; expected: number }
  hint?: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2', className)} data-testid="scan-bar">
      <ScanBarcode className="h-5 w-5 shrink-0 text-sky-700" aria-hidden />
      <p className="min-w-0 flex-1 basis-48 text-sm text-sky-950">
        {hint}
        {progress && progress.counted > 0 && (
          <span className="ml-1 font-semibold tabular-nums">Сканирани {progress.counted} от {progress.expected} бр.</span>
        )}
      </p>
      <CameraScanButton onScan={onScan} notice={notice} onCloseNotice={onCloseNotice} />
    </div>
  )
}
