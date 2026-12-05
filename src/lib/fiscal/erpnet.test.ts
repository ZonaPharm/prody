import { describe, expect, it } from 'vitest'
import { buildReceiptRequest, buildReversalRequest, itemText, readDeviceResult, readPrinters, receiptTotal, ITEM_TEXT_MAX } from './erpnet'

const UNP = 'DT279013-0001-0000042'

describe('itemText', () => {
  it('one line, single spaces', () => {
    expect(itemText('  Чай\nот   мента\t50 г ')).toBe('Чай от мента 50 г')
  })
  it('cut to what the device prints', () => {
    const t = itemText('Много дълго име на продукт, което не се събира на един ред')
    expect(t.length).toBeLessThanOrEqual(ITEM_TEXT_MAX)
    expect(t.startsWith('Много дълго име')).toBe(true)
  })
  it('never empty', () => {
    expect(itemText('   ')).toBe('Артикул')
  })
})

describe('receiptTotal', () => {
  it('sums in cents, no float drift', () => {
    expect(receiptTotal([
      { name: 'a', quantity: 3, unitPrice: 0.1, vatGroup: 'Б' },
      { name: 'b', quantity: 1, unitPrice: 0.2, vatGroup: 'Б' },
    ])).toBe(0.5)
  })
})

describe('buildReceiptRequest', () => {
  it('lines, tax groups and one payment for the whole sum', () => {
    const req = buildReceiptRequest({
      unp: UNP,
      payment: 'card',
      lines: [
        { name: 'Крем', quantity: 2, unitPrice: 12.5, vatGroup: 'Б' },
        { name: 'Книга', quantity: 1, unitPrice: 9.99, vatGroup: 'Г' },
      ],
    })
    expect(req).toEqual({
      uniqueSaleNumber: UNP,
      items: [
        { text: 'Крем', quantity: 2, unitPrice: 12.5, taxGroup: 2 },
        { text: 'Книга', quantity: 1, unitPrice: 9.99, taxGroup: 4 },
      ],
      payments: [{ amount: 34.99, paymentType: 'card' }],
    })
  })
  it('operator and password only when the device wants them', () => {
    const req = buildReceiptRequest({ unp: UNP, payment: 'cash', operator: '1', operatorPassword: '0000', lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatGroup: 'Б' }] })
    expect(req.operator).toBe('1')
    expect(req.operatorPassword).toBe('0000')
    const plain = buildReceiptRequest({ unp: UNP, payment: 'cash', operator: '', lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatGroup: 'Б' }] })
    expect('operator' in plain).toBe(false)
  })
  it('refuses an empty receipt and bad lines', () => {
    expect(() => buildReceiptRequest({ unp: UNP, payment: 'cash', lines: [] })).toThrow()
    expect(() => buildReceiptRequest({ unp: UNP, payment: 'cash', lines: [{ name: 'x', quantity: 0, unitPrice: 1, vatGroup: 'Б' }] })).toThrow()
    expect(() => buildReceiptRequest({ unp: UNP, payment: 'cash', lines: [{ name: 'x', quantity: 1, unitPrice: NaN, vatGroup: 'Б' }] })).toThrow()
    expect(() => buildReceiptRequest({ unp: UNP, payment: 'cash', lines: [{ name: 'x', quantity: 1, unitPrice: 1, vatGroup: 'Д' as any }] })).toThrow()
  })
})

describe('buildReversalRequest', () => {
  it('carries the original receipt and the reason', () => {
    const req = buildReversalRequest({
      original: { unp: UNP, receiptNumber: '0000123', receiptDateTime: '2026-12-05T10:15:00', fiscalMemorySerial: '02279013' },
      lines: [{ name: 'Крем', quantity: 1, unitPrice: 12.5, vatGroup: 'Б' }],
      payment: 'cash',
      reason: 'refund',
    })
    expect(req.uniqueSaleNumber).toBe(UNP)
    expect(req.receiptNumber).toBe('0000123')
    expect(req.fiscalMemorySerialNumber).toBe('02279013')
    expect(req.reason).toBe('refund')
    expect(req.payments).toEqual([{ amount: 12.5, paymentType: 'cash' }])
  })
  it('needs the original receipt data', () => {
    expect(() => buildReversalRequest({
      original: { unp: UNP, receiptNumber: '', receiptDateTime: 'x', fiscalMemorySerial: 'y' },
      lines: [{ name: 'Крем', quantity: 1, unitPrice: 1, vatGroup: 'Б' }], payment: 'cash', reason: 'refund',
    })).toThrow()
  })
})

describe('readDeviceResult', () => {
  it('a printed receipt (ok as a string, as in the protocol examples)', () => {
    expect(readDeviceResult({ ok: 'true', messages: [], receiptNumber: '0000123', receiptDateTime: '2026-12-05T10:15:00', receiptAmount: 34.99, fiscalMemorySerialNumber: '02279013' }))
      .toEqual({ ok: true, warnings: [], receiptNumber: '0000123', receiptDateTime: '2026-12-05T10:15:00', receiptAmount: 34.99, fiscalMemorySerial: '02279013' })
  })
  it('a refusal says why', () => {
    const r = readDeviceResult({ ok: false, messages: [{ type: 'error', code: 'E301', text: 'Няма хартия' }, { type: 'info', text: 'x' }] })
    expect(r.ok).toBe(false)
    expect(r.error).toBe('E301 Няма хартия')
  })
  it('warnings with a success', () => {
    expect(readDeviceResult({ ok: true, messages: [{ type: 'warning', code: 'W201', text: 'Хартията свършва' }] }).warnings).toEqual(['W201 Хартията свършва'])
  })
  it('garbage is a failure', () => {
    expect(readDeviceResult(null).ok).toBe(false)
  })
})

describe('readPrinters', () => {
  it('GET /printers: id → info', () => {
    expect(readPrinters({ dt279013: { uri: 'bg.dt.p.isl.com://COM5', serialNumber: 'dt279013', fiscalMemorySerialNumber: '02279013', model: 'FP-700X' } }))
      .toEqual([{ id: 'dt279013', serialNumber: 'DT279013', fiscalMemorySerialNumber: '02279013', model: 'FP-700X', uri: 'bg.dt.p.isl.com://COM5' }])
  })
})
