'use client'

import { useCallback, useEffect, useRef } from 'react'
import type { TillDevice } from '@/lib/fiscal/server'
import { printGeneration, rawRequest } from '@/lib/fiscal/bridge'
import { isDatecsX } from '@/lib/fiscal/erpnet'
import { docsToRead, KlenInterrupted, readKlenDocument, readLastDocNumber, type KlenDocument, type RawSend } from '@/lib/fiscal/klen'

/**
 * Copies the device's documents (receipts, сторно, X/Z reports) into Prody, as text,
 * so a receipt can be seen 1:1 from any computer later. Runs quietly in the till:
 * on opening, every few minutes, and shortly after each receipt or report. Reads
 * only (never prints); stops as soon as the device prints something.
 */

/** Documents read in one go; the rest follow on the next run. */
const PER_RUN = 40
const UPLOAD_EVERY = 10
const EVERY_MS = 3 * 60_000

export function useKlenMirror(device: TillDevice | null) {
  const running = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // The КЛЕН commands below are in the Datecs C protocol (DP-150, DP-25 …). A Datecs X
  // register (DP-150MX, FP-700X …) takes other parameters and answers differently, so
  // it is not read until that is written and tried on a real X device: its receipts
  // then show as Prody sent them, not 1:1 from the device.
  const readable = !!device && !isDatecsX(device.model)

  const run = useCallback(async () => {
    if (!device || !readable || running.current) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    running.current = true
    const send: RawSend = raw => rawRequest(device.bridge_url, device.printer_id, raw)
    const upload = async (docs: KlenDocument[]) => {
      if (!docs.length) return true
      const res = await fetch('/api/fiscal/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: device.id, documents: docs }),
      })
      return res.ok
    }
    try {
      const res = await fetch(`/api/fiscal/documents?device_id=${encodeURIComponent(device.id)}`)
      if (!res.ok) return
      const { from } = (await res.json()) as { from: number | null }
      let last = await readLastDocNumber(send)
      let batch: KlenDocument[] = []
      for (const n of docsToRead(from, last, PER_RUN)) {
        const gen = printGeneration()
        const doc = await readKlenDocument(send, n, () => printGeneration() !== gen)
        // Something printed meanwhile (another tab, the device's own keys): the read may be mixed up.
        const after = await readLastDocNumber(send)
        if (after !== last || printGeneration() !== gen) break
        last = after
        if (doc) batch.push(doc)
        if (batch.length >= UPLOAD_EVERY) {
          if (!(await upload(batch))) return
          batch = []
        }
      }
      await upload(batch)
    } catch (e) {
      // No device, no internet, or a print in between: the next run goes on from where Prody stopped.
      if (!(e instanceof KlenInterrupted)) console.warn('КЛЕН:', e instanceof Error ? e.message : e)
    } finally {
      running.current = false
    }
  }, [device, readable])

  /** After a receipt or a report: wait until the device is done (and the card slip copy is out). */
  const soon = useCallback((delayMs = 12_000) => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { void run() }, delayMs)
  }, [run])

  useEffect(() => {
    if (!device || !readable) return
    soon(5_000)
    const every = setInterval(() => { void run() }, EVERY_MS)
    return () => {
      clearInterval(every)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [device, readable, run, soon])

  return { readSoon: soon }
}
