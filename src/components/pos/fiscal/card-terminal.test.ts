import { describe, expect, it } from 'vitest'
import { payOnTerminal, terminalInfo, TerminalError, type SerialPortLike } from './card-terminal'
import { toHex } from '@/lib/fiscal/bluepad'

// The terminal's side of Mistral's 0,50 € payment (USB capture, 05.12.2026).
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map(b => parseInt(b, 16)))
const T = {
  info: '3e00000038120f2501014441544543532050415900000000000031393033424236390000000001e664d23f3e1bd20000020153435233626c3547504500d4',
  status: '3e00000002040038',
  ack: '3e000000003e',
  events: ['3e0b0000068200c102001567', '3e0b0000068200c102001765', '3e0b0000068200c102001b69', '3e0b0000068200c102000371'],
  result: '3e0e00003401df050400000000df0604000000008104000000329f410400001780df070c363333393131363933313432df0806423244554a5680',
}

type Script = (sent: string, push: (h: string) => void, n: number) => void

/** A port that answers what the till writes as the script says. */
function fakePort(script: Script, opts: { openFails?: boolean } = {}) {
  let ctrl!: ReadableStreamDefaultController<Uint8Array>
  const written: string[] = []
  let opened = false
  let closed = false
  const readable = new ReadableStream<Uint8Array>({ start(c) { ctrl = c } })
  const push = (h: string) => {
    // Split each frame in two chunks, as USB does.
    const b = hex(h)
    const cut = Math.max(1, Math.floor(b.length / 2))
    setTimeout(() => { ctrl.enqueue(b.subarray(0, cut)); ctrl.enqueue(b.subarray(cut)) }, 1)
  }
  const writable = new WritableStream<Uint8Array>({
    write(chunk) { written.push(toHex(chunk)); script(toHex(chunk), push, written.length) },
  })
  const port: SerialPortLike = {
    async open() { if (opts.openFails) throw new Error('Failed to open serial port.'); opened = true },
    async close() { closed = true },
    readable, writable,
  }
  return { port, written, state: () => ({ opened, closed }) }
}

const mistralLike: Script = (sent, push) => {
  if (sent === '3e010000003f') push(T.info)
  else if (sent === '3e40000001037c') push(T.status)
  else if (sent.startsWith('3e3d00000d0101')) { push(T.ack); T.events.forEach(push); push(T.result) }
  else push(T.ack)
}

const DATE = { year: 2026, month: 12, day: 5 }

describe('payOnTerminal', () => {
  it('sends what Mistral sent and reports the approval', async () => {
    const steps: (number | null)[] = []
    const f = fakePort(mistralLike)
    const out = await payOnTerminal(f.port, 0.5, { date: DATE, onStep: s => steps.push(s) })
    expect(out).toMatchObject({ status: 'approved', result: { authCode: 'B2DUJV', rrn: '633911693142', amount: 50 } })
    expect(f.written.slice(0, 4)).toEqual(['3e010000003f', '3e40000001037c', '3e3d0000010301', '3e3d00000d01019a0326120581040000003211'])
    expect(f.written[4].startsWith('3e3d000052')).toBe(true)
    expect(f.written[5]).toBe('3e3d0000010301')
    expect(f.written.filter(w => w.startsWith('3e3d00000d')).length).toBe(1)
    expect(steps).toEqual([0x15, 0x17, 0x1b, 0x03])
    expect(f.state().closed).toBe(true)
  })

  it('is declined when the terminal took another amount', async () => {
    const f = fakePort(mistralLike)
    const out = await payOnTerminal(f.port, 0.51, { date: DATE })
    expect(out.status).toBe('declined')
  })

  it('is unknown, never resent, when no answer comes after the amount', async () => {
    const f = fakePort((sent, push) => {
      if (sent === '3e010000003f') push(T.info)
      else if (!sent.startsWith('3e3d00000d')) push(T.ack)
    })
    const out = await payOnTerminal(f.port, 0.5, { date: DATE, timeoutMs: 50 })
    expect(out.status).toBe('unknown')
    expect(f.written.filter(w => w.startsWith('3e3d00000d')).length).toBe(1)
  })

  it('throws before sending any amount when the terminal is silent', async () => {
    const f = fakePort(() => {})
    await expect(payOnTerminal(f.port, 0.5, { date: DATE })).rejects.toBeInstanceOf(TerminalError)
    expect(f.written.some(w => w.startsWith('3e3d00000d'))).toBe(false)
  }, 10_000)

  it('says the port is busy when it cannot be opened (Mistral holds it)', async () => {
    const f = fakePort(mistralLike, { openFails: true })
    await expect(payOnTerminal(f.port, 0.5, { date: DATE })).rejects.toThrow(/зает/)
  })
})

describe('terminalInfo', () => {
  it('reads the name and serial without charging', async () => {
    const f = fakePort(mistralLike)
    expect(await terminalInfo(f.port)).toEqual({ name: 'DATECS PAY', serial: '1903BB69' })
    expect(f.written).toEqual(['3e010000003f'])
  })
})
