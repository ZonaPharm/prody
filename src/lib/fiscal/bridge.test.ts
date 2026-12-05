import { describe, expect, it } from 'vitest'
import { BridgeError, listPrinters, printReceipt, printServiceReceipt, runCommand } from './bridge'
import type { ErpNetReceipt } from './erpnet'

const REQ: ErpNetReceipt = { uniqueSaleNumber: 'DT279013-0001-0000001', items: [{ text: 'Чай', quantity: 1, unitPrice: 2, taxGroup: 2 }], payments: [{ amount: 2, paymentType: 'cash' }] }
const noSleep = async () => {}

type Route = (url: string, init?: RequestInit) => unknown | Promise<unknown>
function fakeFetch(route: Route) {
  const calls: string[] = []
  const f = async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    const out = await route(url, init)
    if (out instanceof Error) throw out
    return new Response(JSON.stringify(out), { status: 200 })
  }
  return { f, calls }
}
const netDown = () => new TypeError('Failed to fetch')

describe('printReceipt', () => {
  it('a printed receipt, sent with its task id', async () => {
    const { f, calls } = fakeFetch(() => ({ ok: 'true', receiptNumber: '0000007', receiptDateTime: '2026-12-05T10:00:00', fiscalMemorySerialNumber: '02279013' }))
    const r = await printReceipt('http://localhost:8001/', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep })
    expect(r).toMatchObject({ ok: true, receiptNumber: '0000007' })
    expect(calls[0]).toBe('POST http://localhost:8001/printers/dt279013/receipt?asyncTimeout=20000&taskId=abc1')
  })
  it('сторно goes to reversalreceipt', async () => {
    const { f, calls } = fakeFetch(() => ({ ok: true, receiptNumber: '8' }))
    await printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep, reversal: true })
    expect(calls[0]).toContain('/printers/dt279013/reversalreceipt?')
  })
  it('a device refusal comes back as not ok, with the reason', async () => {
    const { f } = fakeFetch(() => ({ ok: false, messages: [{ type: 'error', text: 'Няма хартия' }] }))
    const r = await printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep })
    expect(r).toMatchObject({ ok: false, error: 'Няма хартия' })
  })
  it('ErpNet.FP not running: unreachable (nothing printed)', async () => {
    const { f } = fakeFetch(() => netDown())
    await expect(printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep }))
      .rejects.toMatchObject({ kind: 'unreachable' })
  })
  it('answer lost but the task finished: its result, no second print', async () => {
    const { f, calls } = fakeFetch(url => url.includes('/taskinfo')
      ? { taskStatus: 'finished', result: { ok: true, receiptNumber: '0000009' } }
      : netDown())
    const r = await printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep })
    expect(r.receiptNumber).toBe('0000009')
    expect(calls.filter(c => c.includes('/receipt?'))).toHaveLength(1)
  })
  it('still running: waits for the task', async () => {
    let polls = 0
    const { f } = fakeFetch(url => {
      if (!url.includes('/taskinfo')) return { taskId: 'abc1' }
      polls++
      return polls < 3 ? { taskStatus: 'running' } : { taskStatus: 'finished', result: { ok: true, receiptNumber: '10' } }
    })
    const r = await printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep })
    expect(r.receiptNumber).toBe('10')
    expect(polls).toBe(3)
  })
  it('ErpNet.FP is there but never got the task: unreachable', async () => {
    const { f } = fakeFetch(url => url.includes('/taskinfo') ? { taskStatus: 'unknown' } : netDown())
    await expect(printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep }))
      .rejects.toMatchObject({ kind: 'unreachable' })
  })
  it('no answer and nothing to ask: unknown, the seller decides', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    const { f } = fakeFetch(url => url.includes('/taskinfo') ? netDown() : abort)
    const err = await printReceipt('http://localhost:8001', 'dt279013', REQ, 'abc1', { fetch: f, sleep: noSleep }).catch(e => e)
    expect(err).toBeInstanceOf(BridgeError)
    expect(err.kind).toBe('unknown')
  })
})

describe('other commands', () => {
  it('money in sends the amount', async () => {
    let body = ''
    const { f, calls } = fakeFetch((_u, init) => { body = String(init?.body); return { ok: true } })
    const r = await runCommand('http://localhost:8001', 'dt279013', 'deposit', { amount: 50 }, { fetch: f })
    expect(r.ok).toBe(true)
    expect(calls[0]).toBe('POST http://localhost:8001/printers/dt279013/deposit')
    expect(JSON.parse(body)).toEqual({ amount: 50 })
  })
  it('lists printers', async () => {
    const { f } = fakeFetch(() => ({ dt279013: { serialNumber: 'DT279013', model: 'FP-700X' } }))
    expect(await listPrinters('http://localhost:8001', { fetch: f })).toEqual([{ id: 'dt279013', serialNumber: 'DT279013', model: 'FP-700X', fiscalMemorySerialNumber: undefined, uri: undefined }])
  })
})

describe('printServiceReceipt (служебен бон: 38, 42…, 39)', () => {
  const sent = (calls: { url: string; body: string }[]) => calls.map(c => JSON.parse(c.body).rawRequest)
  function rec(answer: (raw: string) => unknown) {
    const calls: { url: string; body: string }[] = []
    const f = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) })
      return new Response(JSON.stringify(answer(JSON.parse(String(init?.body)).rawRequest)), { status: 200 })
    }
    return { f, calls }
  }
  it('opens, prints each line, closes', async () => {
    const { f, calls } = rec(() => ({ ok: true }))
    const r = await printServiceReceipt('http://localhost:8001', 'da028030', ['ПЛАЩАНЕ С КАРТА', 'AC B2DUJV\tRRN 1'], { fetch: f })
    expect(r.ok).toBe(true)
    expect(calls[0].url).toBe('http://localhost:8001/printers/da028030/rawrequest')
    expect(sent(calls)).toEqual(['&', '*ПЛАЩАНЕ С КАРТА', '*AC B2DUJV RRN 1', "'"])
  })
  it('still closes the receipt when a line fails', async () => {
    const { f, calls } = rec(raw => raw.startsWith('*') ? { ok: false, messages: [{ type: 'error', text: 'Грешка' }] } : { ok: true })
    const r = await printServiceReceipt('http://localhost:8001', 'da028030', ['a', 'b'], { fetch: f })
    expect(r.ok).toBe(false)
    expect(sent(calls)).toEqual(['&', '*a', "'"])
  })
  it('prints nothing more when it cannot open', async () => {
    const { f, calls } = rec(() => ({ ok: false, messages: [{ type: 'error', text: 'Отворен бон' }] }))
    const r = await printServiceReceipt('http://localhost:8001', 'da028030', ['a'], { fetch: f })
    expect(r.ok).toBe(false)
    expect(sent(calls)).toEqual(['&'])
  })
})
