/**
 * Talks to ErpNet.FP on the store's computer, from the browser (the server cannot
 * reach it). Chrome asks once to allow the page to reach the local network.
 *
 * The hard case is a lost answer: the receipt may or may not have printed. Every
 * receipt is sent with its own taskId, and ErpNet.FP keeps the result of a task
 * until it is read once, so after a lost answer the till asks for the task's result
 * instead of printing again. Only when that also tells nothing does the seller decide
 * ("Излезе ли бонът?").
 */

import { readDeviceResult, readPrinters, type BridgePrinter, type DeviceResult, type ErpNetReceipt, type ErpNetReversal } from './erpnet'

export type BridgeErrorKind =
  /** ErpNet.FP did not answer at all: the receipt was not printed. */
  | 'unreachable'
  /** The answer was lost after the request went out: it may have printed. */
  | 'unknown'

export class BridgeError extends Error {
  constructor(public kind: BridgeErrorKind, message: string) {
    super(message)
    this.name = 'BridgeError'
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface BridgeOptions {
  fetch?: FetchLike
  /** For tests: no real waiting. */
  sleep?: (ms: number) => Promise<void>
}

const RECEIPT_WAIT_MS = 20_000
const POLL_EVERY_MS = 1_000
const POLL_FOR_MS = 60_000
/** A card paid on the terminal wired to the device: the customer may take a while with the PIN. */
const POLL_FOR_CARD_MS = 180_000

/**
 * Goes up whenever this page sends the device something that prints. Reading a
 * document from the device's memory (./klen.ts) takes many small requests; a print in
 * between loses its place, so such a read is thrown away and done again later.
 */
let printCount = 0
export function printGeneration(): number { return printCount }
function printing() { printCount++ }

function base(url: string): string {
  return url.replace(/\/+$/, '')
}

function defaultSleep(ms: number) {
  return new Promise<void>(r => setTimeout(r, ms))
}

async function call(opts: BridgeOptions, url: string, init: RequestInit & { timeoutMs: number }): Promise<unknown> {
  const f = opts.fetch ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs)
  try {
    const res = await f(url, { ...init, signal: controller.signal })
    const text = await res.text()
    try { return text ? JSON.parse(text) : {} } catch { return { ok: false, messages: [{ type: 'error', text: text.slice(0, 200) }] } }
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new BridgeError('unknown', 'Касовият апарат не отговори навреме')
    throw new BridgeError('unreachable', 'Няма връзка с програмата за касовия апарат (ErpNet.FP) на този компютър')
  } finally {
    clearTimeout(timer)
  }
}

function post(opts: BridgeOptions, url: string, body: unknown, timeoutMs: number) {
  return call(opts, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    timeoutMs,
  })
}

/** The printers ErpNet.FP sees on this computer (Настройки → Касови апарати → „Намери“). */
export async function listPrinters(bridgeUrl: string, opts: BridgeOptions = {}): Promise<BridgePrinter[]> {
  const json = await call(opts, `${base(bridgeUrl)}/printers`, { method: 'GET', timeoutMs: 8_000 })
  return readPrinters(json)
}

export type TaskState = { state: 'unknown' | 'enqueued' | 'running' } | { state: 'finished'; result: DeviceResult }

export async function taskInfo(bridgeUrl: string, taskId: string, opts: BridgeOptions = {}): Promise<TaskState> {
  const json = await call(opts, `${base(bridgeUrl)}/printers/taskinfo?id=${encodeURIComponent(taskId)}`, { method: 'GET', timeoutMs: 8_000 }) as any
  const status = String(json?.taskStatus ?? json?.status ?? 'unknown').toLowerCase()
  if (status === 'finished') return { state: 'finished', result: readDeviceResult(json?.result ?? json) }
  if (status === 'enqueued' || status === 'running') return { state: status }
  return { state: 'unknown' }
}

/** Waits for a task that ErpNet.FP is still doing (the device is slow or busy). */
async function waitForTask(bridgeUrl: string, taskId: string, opts: BridgeOptions & { cardTerminal?: boolean }): Promise<DeviceResult | null> {
  const sleep = opts.sleep ?? defaultSleep
  const limit = opts.cardTerminal ? POLL_FOR_CARD_MS : POLL_FOR_MS
  for (let waited = 0; waited < limit; waited += POLL_EVERY_MS) {
    let info: TaskState
    try {
      info = await taskInfo(bridgeUrl, taskId, opts)
    } catch {
      return null
    }
    if (info.state === 'finished') return info.result
    if (info.state === 'unknown') return null
    await sleep(POLL_EVERY_MS)
  }
  return null
}

/**
 * Prints a receipt (or a сторно) and returns the device's answer. Throws BridgeError
 * 'unreachable' when nothing reached the device, 'unknown' when it cannot tell.
 * A device refusal (no paper, open cover, …) comes back as { ok: false, error }.
 */
export async function printReceipt(
  bridgeUrl: string,
  printerId: string,
  request: ErpNetReceipt | ErpNetReversal,
  taskId: string,
  opts: BridgeOptions & { reversal?: boolean; cardTerminal?: boolean } = {},
): Promise<DeviceResult> {
  printing()
  const path = opts.reversal ? 'reversalreceipt' : 'receipt'
  const url = `${base(bridgeUrl)}/printers/${encodeURIComponent(printerId)}/${path}?asyncTimeout=${RECEIPT_WAIT_MS}&taskId=${encodeURIComponent(taskId)}`
  let json: any
  try {
    json = await post(opts, url, request, RECEIPT_WAIT_MS + 10_000)
  } catch (e) {
    if (!(e instanceof BridgeError)) throw e
    // Did the task reach ErpNet.FP? Ask for it by its id.
    let info: TaskState
    try {
      info = await taskInfo(bridgeUrl, taskId, opts)
    } catch {
      // ErpNet.FP does not answer at all.
      if (e.kind === 'unreachable') throw e
      throw new BridgeError('unknown', e.message)
    }
    if (info.state === 'finished') return info.result
    if (info.state === 'unknown') {
      // ErpNet.FP is there but never got this task: nothing was printed.
      if (e.kind === 'unreachable') throw new BridgeError('unreachable', e.message)
      throw new BridgeError('unknown', e.message)
    }
    const done = await waitForTask(bridgeUrl, taskId, opts)
    if (done) return done
    throw new BridgeError('unknown', 'Касовият апарат още не е отговорил')
  }
  // Not done within asyncTimeout: ErpNet.FP hands back the task id to ask later.
  if (json && json.taskId && json.ok === undefined) {
    const done = await waitForTask(bridgeUrl, taskId, opts)
    if (done) return done
    throw new BridgeError('unknown', 'Касовият апарат още не е отговорил')
  }
  return readDeviceResult(json)
}

export type DeviceCommand = 'xreport' | 'zreport' | 'duplicate' | 'deposit' | 'withdraw'

/** X/Z report, duplicate of the last receipt, money in or out. */
export async function runCommand(
  bridgeUrl: string,
  printerId: string,
  command: DeviceCommand,
  body: { amount?: number } = {},
  opts: BridgeOptions = {},
): Promise<DeviceResult> {
  printing()
  const url = `${base(bridgeUrl)}/printers/${encodeURIComponent(printerId)}/${command}`
  // A Z report prints a long strip; give it time.
  const json = await post(opts, url, body, command === 'zreport' ? 90_000 : 30_000)
  return readDeviceResult(json)
}

/**
 * One command straight to the device (POST /printers/{id}/rawrequest): the first
 * character is the command byte, the rest its data, as in the Datecs protocol.
 */
export async function rawRequest(bridgeUrl: string, printerId: string, raw: string, opts: BridgeOptions = {}): Promise<DeviceResult & { rawResponse?: string }> {
  const json = await post(opts, `${base(bridgeUrl)}/printers/${encodeURIComponent(printerId)}/rawrequest`, { rawRequest: raw }, 30_000) as { rawResponse?: unknown }
  return { ...readDeviceResult(json), rawResponse: json?.rawResponse != null ? String(json.rawResponse) : undefined }
}

/**
 * „Служебен бон“ with these lines (Datecs DP-150 protocol v2.15: 38 open, 42 text,
 * 39 close): the store's copy of the card slip, as Mistral prints it. The close is
 * tried even when a line fails, so the device is not left with an open receipt.
 */
export async function printServiceReceipt(bridgeUrl: string, printerId: string, lines: string[], opts: BridgeOptions = {}): Promise<DeviceResult> {
  printing()
  const open = await rawRequest(bridgeUrl, printerId, String.fromCharCode(38), opts)
  if (!open.ok) return open
  let failed: DeviceResult | null = null
  for (const line of lines) {
    const r = await rawRequest(bridgeUrl, printerId, String.fromCharCode(42) + line.replace(/[\r\n\t]+/g, ' ').slice(0, 40), opts)
    if (!r.ok) { failed = r; break }
  }
  const close = await rawRequest(bridgeUrl, printerId, String.fromCharCode(39), opts)
  return failed ?? close
}

/** Is the device there and ready? (GET /printers/{id}/status) */
export async function deviceStatus(bridgeUrl: string, printerId: string, opts: BridgeOptions = {}): Promise<DeviceResult & { deviceDateTime?: string }> {
  const json = await call(opts, `${base(bridgeUrl)}/printers/${encodeURIComponent(printerId)}/status`, { method: 'GET', timeoutMs: 10_000 }) as any
  return { ...readDeviceResult(json), deviceDateTime: json?.deviceDateTime ? String(json.deviceDateTime) : undefined }
}
