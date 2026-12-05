/**
 * The card terminal (Datecs BluePad, datecs pay) on the till's computer, driven from
 * Chrome through Web Serial: the seller picks its COM port once on that computer,
 * and the till then sends the amount itself and waits for "approved".
 *
 * Only one program can hold the port: Mistral must be closed.
 * Frames: src/lib/fiscal/bluepad.ts.
 */
import {
  CMD, RECEIPT_TAGS, decodeFrames, encodeFrame, purchaseData, readEvent, readInfo, readPaymentResult, readReceiptData, toCents, toHex,
  type Frame, type PaymentResult, type TerminalInfo,
} from '@/lib/fiscal/bluepad'

/** What the till needs from a Web Serial port (also a fake one in the tests). */
export type SerialPortLike = {
  open(options: { baudRate: number }): Promise<void>
  close(): Promise<void>
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  getInfo?(): { usbVendorId?: number; usbProductId?: number }
}

const BAUD = 115200
const REPLY_MS = 3000

export class TerminalError extends Error {}

/** One open connection to the terminal: frames in, frames out. */
class Link {
  private buf: Uint8Array = new Uint8Array(0)
  private frames: Frame[] = []
  private wake: (() => void) | null = null
  private closed = false
  private reader: ReadableStreamDefaultReader<Uint8Array>
  private writer: WritableStreamDefaultWriter<Uint8Array>

  constructor(private port: SerialPortLike) {
    if (!port.readable || !port.writable) throw new TerminalError('Портът на терминала не е отворен')
    this.reader = port.readable.getReader()
    this.writer = port.writable.getWriter()
    void this.pump()
  }

  private async pump() {
    try {
      for (;;) {
        const { value, done } = await this.reader.read()
        if (done) break
        if (!value?.length) continue
        const all = new Uint8Array(this.buf.length + value.length)
        all.set(this.buf)
        all.set(value, this.buf.length)
        const out = decodeFrames(all)
        this.buf = out.rest
        if (out.frames.length) {
          this.frames.push(...out.frames)
          this.wake?.()
        }
      }
    } catch { /* port closed or unplugged */ }
    this.closed = true
    this.wake?.()
  }

  async send(cmd: number, data: ArrayLike<number> = []) {
    await this.writer.write(encodeFrame(cmd, data))
  }

  /** The next frame `want` accepts; the others go to `other`. Null when the time is up. */
  async next(want: (f: Frame) => boolean, ms: number, other?: (f: Frame) => void): Promise<Frame | null> {
    const until = Date.now() + ms
    for (;;) {
      while (this.frames.length) {
        const f = this.frames.shift()!
        if (want(f)) return f
        other?.(f)
      }
      const left = until - Date.now()
      if (left <= 0 || this.closed) return null
      await new Promise<void>(resolve => {
        const t = setTimeout(resolve, left)
        this.wake = () => { clearTimeout(t); this.wake = null; resolve() }
      })
    }
  }

  async request(cmd: number, data: ArrayLike<number> = [], ms = REPLY_MS): Promise<Frame | null> {
    await this.send(cmd, data)
    return this.next(f => f.cmd === CMD.reply, ms)
  }

  async close() {
    try { await this.reader.cancel() } catch { /* already closed */ }
    try { this.reader.releaseLock() } catch { /* ignore */ }
    try { this.writer.releaseLock() } catch { /* ignore */ }
    try { await this.port.close() } catch { /* ignore */ }
  }
}

async function openLink(port: SerialPortLike): Promise<Link> {
  try {
    await port.open({ baudRate: BAUD })
  } catch (e) {
    const msg = e instanceof Error ? e.message : ''
    if (/already open/i.test(msg)) {
      // Left open by an earlier try in this tab: reuse it.
    } else {
      throw new TerminalError('Портът на терминала е зает или изключен. Затворете Мистрал и проверете кабела.')
    }
  }
  return new Link(port)
}

/** Name and serial of the terminal: checks the connection, charges nothing. */
export async function terminalInfo(port: SerialPortLike): Promise<TerminalInfo> {
  const link = await openLink(port)
  try {
    const reply = (await link.request(CMD.info)) ?? (await link.request(CMD.info))
    if (!reply) throw new TerminalError('Терминалът не отговаря. Проверете дали е включен и в основния екран.')
    return readInfo(reply.data)
  } finally {
    await link.close()
  }
}

export type PayOutcome =
  /** The terminal took the money. */
  | { status: 'approved'; result: PaymentResult; receipt: Map<string, Uint8Array> | null }
  /** The terminal answered, but not with an approval. */
  | { status: 'declined'; result: PaymentResult }
  /** The amount went to the terminal but no answer came back: look at the terminal. */
  | { status: 'unknown'; error: string }

/**
 * Charges `amount` € on the terminal, as Mistral does. Throws TerminalError only
 * while nothing was charged yet (the amount never reached the terminal).
 */
export async function payOnTerminal(
  port: SerialPortLike,
  amount: number,
  opts: { date: { year: number; month: number; day: number }; onStep?: (step: number | null) => void; timeoutMs?: number },
): Promise<PayOutcome> {
  const cents = toCents(amount)
  const link = await openLink(port)
  let sent = false
  try {
    const hello = (await link.request(CMD.info)) ?? (await link.request(CMD.info))
    if (!hello) throw new TerminalError('Терминалът не отговаря. Проверете дали е включен и в основния екран.')
    await link.request(CMD.status, [0x03])
    await link.request(CMD.transaction, [0x03])

    sent = true
    await link.send(CMD.transaction, purchaseData(cents, opts.date))
    // From here on money may move: never throw, never send the amount again.
    const onOther = (f: Frame) => { if (f.cmd === CMD.event) opts.onStep?.(readEvent(f.data)) }
    const result = await link.next(f => f.cmd === CMD.result, opts.timeoutMs ?? 180_000, onOther)
    if (!result) return { status: 'unknown', error: 'Терминалът не каза дали плащането е минало.' }

    const read = readPaymentResult(result.data, cents)
    // Mistral then asks for the receipt data (it prints the card slip from it) and
    // closes the transaction; do the same.
    let receipt: Map<string, Uint8Array> | null = null
    try {
      const data = await link.request(CMD.transaction, RECEIPT_TAGS, 5000)
      if (data) {
        receipt = readReceiptData(data.data)
        rememberPayment(toHex(result.data), toHex(data.data))
      } else {
        rememberPayment(toHex(result.data), null)
      }
      await link.request(CMD.transaction, [0x03])
    } catch { /* the payment itself is already decided */ }
    return read.approved ? { status: 'approved', result: read, receipt } : { status: 'declined', result: read }
  } catch (e) {
    if (sent) return { status: 'unknown', error: 'Връзката с терминала прекъсна.' }
    if (e instanceof TerminalError) throw e
    throw new TerminalError('Връзката с терминала прекъсна, преди да изпратим сумата.')
  } finally {
    await link.close()
  }
}

/* ---------- the last payments' raw data, to finish reading the slip ---------- */

const LAST_KEY = 'prody_card_last'

export type RememberedPayment = { at: string; result: string; receipt: string | null }

function rememberPayment(result: string, receipt: string | null) {
  try {
    const list = lastPayments()
    list.unshift({ at: new Date().toISOString(), result, receipt })
    window.localStorage.setItem(LAST_KEY, JSON.stringify(list.slice(0, 5)))
  } catch { /* no storage: only the diagnostics are lost */ }
}

/** The terminal's raw answers for the last few payments on this computer (no card number: it is masked by the terminal). */
export function lastPayments(): RememberedPayment[] {
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(LAST_KEY)
    return raw ? (JSON.parse(raw) as RememberedPayment[]) : []
  } catch { return [] }
}

/* ---------- which port is the terminal, on this computer ---------- */

const KEY = 'prody_card_terminal'

type Saved = { usbVendorId?: number; usbProductId?: number }

type SerialApi = {
  getPorts(): Promise<SerialPortLike[]>
  requestPort(options?: object): Promise<SerialPortLike>
}

function serialApi(): SerialApi | null {
  if (typeof navigator === 'undefined') return null
  return ((navigator as unknown as { serial?: SerialApi }).serial) ?? null
}

/** Chrome or Edge on a computer: the till can talk to a terminal on a COM port. */
export function serialSupported(): boolean {
  return serialApi() !== null
}

function readSaved(): Saved | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    return raw ? (JSON.parse(raw) as Saved) : null
  } catch { return null }
}

/** The terminal port chosen earlier on this computer, if Chrome still allows it. */
export async function savedTerminalPort(): Promise<SerialPortLike | null> {
  const api = serialApi()
  const saved = readSaved()
  if (!api || !saved) return null
  const ports = await api.getPorts()
  return ports.find(p => {
    const i = p.getInfo?.() ?? {}
    return i.usbVendorId === saved.usbVendorId && i.usbProductId === saved.usbProductId
  }) ?? null
}

/** Chrome's list of ports: the seller picks the terminal (needs a click). */
export async function chooseTerminalPort(): Promise<SerialPortLike> {
  const api = serialApi()
  if (!api) throw new TerminalError('Този браузър не може да говори с терминала. Използвайте Chrome или Edge.')
  let port: SerialPortLike
  try {
    port = await api.requestPort()
  } catch {
    throw new TerminalError('Не беше избран порт.')
  }
  const i = port.getInfo?.() ?? {}
  try { window.localStorage.setItem(KEY, JSON.stringify({ usbVendorId: i.usbVendorId, usbProductId: i.usbProductId })) } catch { /* private mode */ }
  return port
}

export function forgetTerminalPort() {
  try { window.localStorage.removeItem(KEY) } catch { /* ignore */ }
}

export function hasSavedTerminal(): boolean {
  return typeof window !== 'undefined' && readSaved() !== null
}
