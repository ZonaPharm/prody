'use client'

import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { countScan, countText, type CountRow, type Counts } from '@/lib/barcodes/count'
import { useScanNotice } from './scan-ui'
import { useBarcodeScanner } from './use-barcode-scanner'

/** Name of a product that has this code, from the whole catalogue (null: no such code). */
export async function lookupCodeName(code: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/barcodes/lookup?code=${encodeURIComponent(code)}`)
    if (!res.ok) return null
    const body = await res.json()
    return body.products?.[0]?.name ?? null
  } catch {
    return null
  }
}

/**
 * Counting a checklist by scanning (Етикетиране, опаковане, приемане в
 * магазина, Получаване). Each scan is one piece of the row with that product:
 *   - a short beep and green while the row fills;
 *   - two beeps when it is full, and the row is ticked (onComplete);
 *   - a buzz and a red notice for a product that is not in the list
 *     ("Х не е в тази пратка") or one piece too many.
 * "−1" (undo) takes back a piece; a row that drops below full is unticked.
 */
export function useCountScan({ rows, listName, onComplete, onIncomplete, enabled = true }: {
  rows: CountRow[]
  /** "тази пратка", "тази доставка"…: for "Х не е в тази пратка". */
  listName: string
  onComplete: (rowId: string) => void
  onIncomplete: (rowId: string) => void
  enabled?: boolean
}) {
  const [counts, setCounts] = useState<Counts>({})
  const [flash, setFlash] = useState<{ id: string; at: number } | null>(null)
  const { notice, show, clear } = useScanNotice()
  const countsRef = useRef(counts)
  const rowsRef = useRef(rows)
  useLayoutEffect(() => { countsRef.current = counts; rowsRef.current = rows })

  const setCount = (id: string, n: number) => {
    const next = { ...countsRef.current, [id]: n }
    countsRef.current = next
    setCounts(next)
  }

  const scanSeq = useRef(0)

  const handleScan = useCallback((code: string) => {
    const seq = ++scanSeq.current
    const result = countScan(rowsRef.current, countsRef.current, code)
    if (result.kind === 'not_in_list') {
      show('error', `Този продукт не е в ${listName}`, `Код ${result.code}. Нищо не е отметнато.`)
      void lookupCodeName(result.code).then(name => {
        if (seq !== scanSeq.current) return // a newer scan is on screen
        if (name) show('error', `${name} не е в ${listName}`, 'Оставете го настрана и кажете на админ. Нищо не е отметнато.', { silent: true })
        else show('error', 'Непознат баркод', `Няма продукт с код ${result.code}. Нищо не е отметнато.`, { silent: true })
      })
      return
    }
    const { row, count } = result
    setCount(row.id, count)
    setFlash({ id: row.id, at: Date.now() })
    document.querySelector(`[data-scan-row="${CSS.escape(row.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    if (result.kind === 'over') {
      show('error', `В повече: ${row.name}`, `${countText(count, row.expected)}. Сканирахте ли го два пъти? Махнете бройката с „−1“.`)
    } else if (result.complete) {
      onComplete(row.id)
      show('done', row.name, `Всички ${row.expected} бр. Редът е отметнат.`)
    } else {
      show('ok', row.name, countText(count, row.expected))
    }
  }, [listName, onComplete, show])

  useBarcodeScanner(handleScan, { enabled })

  const undo = useCallback((id: string) => {
    const row = rowsRef.current.find(r => r.id === id)
    const n = countsRef.current[id] ?? 0
    if (!row || n <= 0) return
    setCount(id, n - 1)
    if (n === row.expected) onIncomplete(id)
    clear()
  }, [clear, onIncomplete])

  /** Forget a row's scans (the person unticked it by hand). */
  const resetRow = useCallback((id: string) => {
    if (countsRef.current[id]) setCount(id, 0)
  }, [])

  return { counts, handleScan, undo, resetRow, notice, clearNotice: clear, flash }
}
