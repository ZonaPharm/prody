'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Loader2, Search } from 'lucide-react'
import type { DeliveryProduct } from '@/lib/deliveries/products'
import { looksLikeCode } from '@/lib/barcodes'
import { cn } from '@/lib/utils'
import { CameraScanButton, ScanNoticeBanner, useScanNotice } from '@/components/scan/scan-ui'
import { useBarcodeScanner } from '@/components/scan/use-barcode-scanner'

/** The product with exactly this barcode (factory or internal), or null. */
async function findByCode(code: string): Promise<DeliveryProduct | null> {
  const res = await fetch(`/api/deliveries/products/search?code=${encodeURIComponent(code)}`)
  const data = await res.json()
  if (!res.ok) throw new Error(data.error || 'Търсенето не мина')
  return (data as DeliveryProduct[])[0] ?? null
}

/**
 * The search field of the entry screen: type a name or code, pick with the
 * mouse or with ↑ ↓ and Enter.
 *
 * A barcode (scanner anywhere on the page, the camera, or digits and Enter in
 * the field) adds only the product with exactly that code, with a beep; a code
 * no product has is a red notice and a buzz, and onUnknownCode (e.g. "Нов
 * продукт" with the code filled in). It used to take the first hit of the
 * search, which could be another product whose code merely contained the digits.
 */
export function ProductPicker({ onPick, onScanned, onUnknownCode, disabled, placeholder = 'Добави продукт: име, код или баркод и Enter', autoFocus, className, scrollOnFocus }: {
  onPick: (p: DeliveryProduct) => void
  /** A scanned product (onPick when left out); may return the words under its name, e.g. "Количество 3". */
  onScanned?: (p: DeliveryProduct) => string | void
  /** A scanned code that no product has. */
  onUnknownCode?: (code: string) => void
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  className?: string
  /** On a phone the list opens under the field: bring the field up first so the list fits above the keyboard. */
  scrollOnFocus?: boolean
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<DeliveryProduct[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const pendingEnter = useRef(false)
  const navigated = useRef(false)
  const { notice, show, clear } = useScanNotice()
  const [looking, setLooking] = useState(false)

  // The newest handlers (the screen's list changes after every scan), and one scan at a time:
  // two quick scans of the same product make one line with 2, not two lines.
  const handlers = useRef({ onPick, onScanned, onUnknownCode })
  useLayoutEffect(() => { handlers.current = { onPick, onScanned, onUnknownCode } })
  const queue = useRef<Promise<void>>(Promise.resolve())

  const scanOne = useCallback(async (code: string) => {
    setLooking(true)
    try {
      const p = await findByCode(code)
      const h = handlers.current
      if (!p) {
        show('error', 'Няма продукт с този баркод', `Код ${code}.${h.onUnknownCode ? ' Отваря се „Нов продукт“ с попълнен баркод.' : ''}`)
        h.onUnknownCode?.(code)
        return
      }
      const detail = h.onScanned ? h.onScanned(p) : (h.onPick(p), undefined)
      show('ok', p.name, detail || 'Добавен')
      // Let the screen draw the new line before the next scan reads the list.
      await new Promise(r => setTimeout(r, 0))
    } catch (e: any) {
      show('error', 'Сканирането не мина', e?.message)
    } finally {
      setLooking(false)
    }
  }, [show])

  const scanCode = useCallback((code: string) => {
    seq.current++ // drop any search still on its way
    setQ('')
    setResults([])
    setOpen(false)
    queue.current = queue.current.then(() => scanOne(code))
  }, [scanOne])

  useBarcodeScanner(scanCode, { enabled: !disabled, root: rootRef })

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setResults([])
      setLoading(false)
      return
    }
    const my = ++seq.current
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/deliveries/products/search?q=${encodeURIComponent(term)}`)
        const data = await res.json()
        if (my !== seq.current) return
        if (!res.ok) throw new Error(data.error || 'Търсенето не мина')
        setResults(data)
        setActive(0)
        setOpen(true)
        setError('')
        if (pendingEnter.current && data.length > 0) {
          pendingEnter.current = false
          pick(data[0])
        }
      } catch (e: any) {
        if (my === seq.current) setError(e.message)
      } finally {
        if (my === seq.current) setLoading(false)
      }
    }, 250)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  function pick(p: DeliveryProduct) {
    onPick(p)
    setQ('')
    setResults([])
    setOpen(false)
    pendingEnter.current = false
    navigated.current = false
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      navigated.current = true
      setActive(a => Math.min(a + 1, results.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      navigated.current = true
      setActive(a => Math.max(a - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      // Digits and Enter (a scanner typing into the field, or a code typed by hand): that exact code only.
      if (looksLikeCode(q) && !navigated.current) { scanCode(q.trim()); return }
      if (loading) pendingEnter.current = true
      else if (results[active]) pick(results[active])
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={rootRef} className="relative flex gap-1.5">
      <ScanNoticeBanner notice={notice} onClose={clear} />
      <div className="relative min-w-0 flex-1">
      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
      <Input
        ref={inputRef}
        data-scan-own
        value={q}
        disabled={disabled}
        onChange={e => { setQ(e.target.value); setOpen(true); navigated.current = false }}
        onKeyDown={onKeyDown}
        onFocus={() => {
          if (results.length) setOpen(true)
          if (scrollOnFocus && window.innerWidth < 640) inputRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className={cn('pl-8 bg-white scroll-mt-24', className)}
        aria-label="Търсене на продукт"
      />
      {(loading || looking) && <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-muted-foreground" />}
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      {open && q.trim().length >= 2 && !loading && (
        <div className="absolute z-30 mt-1 w-full rounded-md border bg-white shadow-lg max-h-80 overflow-auto">
          {results.length === 0 ? (
            <div className="p-3 text-sm text-muted-foreground">Няма такъв продукт. Използвайте „Нов продукт“.</div>
          ) : (
            results.map((p, i) => (
              <button
                key={p.id}
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(p)}
                onMouseEnter={() => setActive(i)}
                className={cn('flex w-full items-center gap-3 px-3 py-2 text-left text-sm', i === active && 'bg-slate-100')}
              >
                <ProductThumb src={p.image} />
                <span className="flex-1 min-w-0">
                  <span className="block truncate font-medium">{p.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {p.sku ? `${p.sku} · ` : ''}наличност {p.quantity_on_hand} бр.
                    {p.status !== 'active' && <span className="ml-1 text-amber-700">(неактивен)</span>}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
      </div>
      <CameraScanButton onScan={scanCode} notice={notice} onCloseNotice={clear} size="icon" className="h-10 w-10 shrink-0" />
    </div>
  )
}

export function ProductThumb({ src, size = 32 }: { src: string | null; size?: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={size} height={size} className="rounded object-cover bg-slate-100 shrink-0" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded bg-slate-100 shrink-0" style={{ width: size, height: size }} />
  )
}
