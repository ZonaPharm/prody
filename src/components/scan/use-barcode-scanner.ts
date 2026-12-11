'use client'

import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { ScanDetector, keyChar } from '@/lib/barcodes/scanner'

type Editable = HTMLInputElement | HTMLTextAreaElement

function editable(el: EventTarget | null): Editable | null {
  if (el instanceof HTMLTextAreaElement) return el
  if (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file'].includes(el.type)) return el
  return null
}

/** Put back what a React-controlled box held before the scanner typed into it. */
function restoreValue(el: Editable, value: string) {
  if (el.value === value) return
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/** An open dialog (Radix) that `root` is not part of: scans belong to the dialog then. */
function blockedByDialog(root: HTMLElement | null): boolean {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'))
  if (dialogs.length === 0) return false
  return !root || !dialogs.some(d => d.contains(root))
}

/**
 * Takes barcode scanner input anywhere on the page (USB or Bluetooth, the kind
 * that types like a keyboard) and calls onScan with the code. The person does
 * not have to click into a field first.
 *
 * When the cursor happens to be in a box (a quantity, a note), the scanner's
 * digits would land there: the box gets back what it had and the Enter does not
 * reach it, so a code never becomes a count. Typing by hand is untouched.
 *
 * Skipped: while `enabled` is false, while `root` is hidden (a screen rendered
 * twice for phone and computer), while a dialog the screen is not in is open,
 * and inside an element marked data-scan-own (a search box that reads codes itself).
 */
export function useBarcodeScanner(
  onScan: (code: string) => void,
  opts: { enabled?: boolean; root?: RefObject<HTMLElement | null> } = {},
) {
  const { enabled = true, root } = opts
  const onScanRef = useRef(onScan)
  useLayoutEffect(() => { onScanRef.current = onScan })

  useEffect(() => {
    if (!enabled) return
    const detector = new ScanDetector()
    let before: { el: Editable; value: string } | null = null

    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) { detector.reset(); return }
      const rootEl = root?.current ?? null
      if (root && (!rootEl || rootEl.offsetParent === null)) return
      if (blockedByDialog(rootEl)) { detector.reset(); return }
      const target = e.target as HTMLElement | null
      if (target?.closest?.('[data-scan-own]')) { detector.reset(); return }

      const ch = e.key === 'Enter' ? 'Enter' : keyChar(e.key, e.code)
      const now = e.timeStamp || performance.now()
      if (ch !== 'Enter' && ch != null && detector.startsRun(now)) {
        const box = editable(target)
        before = box ? { el: box, value: box.value } : null
      }
      const code = detector.key(ch, now)
      if (!code) return
      e.preventDefault()
      e.stopPropagation()
      if (before && before.el === editable(target)) restoreValue(before.el, before.value)
      before = null
      onScanRef.current(code)
    }
    // Capture on window: the scan is seen before the box's own Enter handler.
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled, root])
}
