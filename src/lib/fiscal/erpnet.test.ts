import { describe, expect, it } from 'vitest'
import { buildReceiptRequest, cleanFooterLine, centerLine, receiptFooterLines, buildReversalRequest, itemText, readDeviceResult, readPrinters, receiptTotal, ITEM_TEXT_MAX, devicePaymentType, operatorErrorAllowed, terminalOnDevice } from './erpnet'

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
  it('status info is not shown as a warning', () => {
    expect(readDeviceResult({ ok: true, messages: [{ type: 'info', text: 'SW7=OFF, SW6=OFF; The printer is in fiscal mode' }] }).warnings).toEqual([])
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

describe('devicePaymentType (card terminal wired to the device)', () => {
  it('leaves cash, and card without a terminal, as they are', () => {
    expect(devicePaymentType('cash', { card_terminal: true, model: 'DP-150' })).toBe('cash')
    expect(devicePaymentType('card', { card_terminal: false, model: 'DP-150' })).toBe('card')
    expect(devicePaymentType('card', {})).toBe('card')
  })
  it('older Datecs registers (DP-150, DP-25): card, never reserved1 (that is НЗОК there)', () => {
    expect(devicePaymentType('card', { card_terminal: true, model: 'DP-150' })).toBe('card')
    expect(devicePaymentType('card', { card_terminal: true, model: null })).toBe('card')
  })
  it('Datecs X devices keep card (ErpNet.FP starts the terminal itself)', () => {
    for (const model of ['DP-150MX', 'FP-700X', 'DP-25X', 'FP-700XE', 'WP-500XR', ' dp-150x ']) {
      expect(devicePaymentType('card', { card_terminal: true, model })).toBe('card')
    }
  })
  it('the receipt carries the device payment type, the sum stays the same', () => {
    const r = buildReceiptRequest({
      unp: 'DA028030-0001-0000001',
      lines: [{ name: 'Ментолзон', quantity: 1, unitPrice: 8.18, vatGroup: 'Б' }],
      payment: 'card',
      paymentType: devicePaymentType('card', { card_terminal: true, model: 'DP-150' }),
    })
    expect(r.payments).toEqual([{ amount: 8.18, paymentType: 'card' }])
  })
})

describe('operatorErrorAllowed (Н-18 чл. 31 ал. 4)', () => {
  it('until the 7th of the next month', () => {
    expect(operatorErrorAllowed('2026-12-05T15:15:12', '2027-01-07')).toBe(true)
    expect(operatorErrorAllowed('2026-12-05T15:15:12', '2027-01-08')).toBe(false)
    expect(operatorErrorAllowed('2026-11-30T23:00:00', '2026-12-07')).toBe(true)
  })
})

describe('terminalOnDevice (the register itself starts the card terminal)', () => {
  it('only for a Datecs X device with the tick', () => {
    expect(terminalOnDevice({ card_terminal: true, model: 'FP-700X' })).toBe(true)
    expect(terminalOnDevice({ card_terminal: true, model: 'DP-150MX' })).toBe(true)
    expect(terminalOnDevice({ card_terminal: false, model: 'FP-700X' })).toBe(false)
  })
  it('never for a DP-150 or an unknown model, even ticked (printed a card receipt with no payment)', () => {
    expect(terminalOnDevice({ card_terminal: true, model: 'DP-150' })).toBe(false)
    expect(terminalOnDevice({ card_terminal: true, model: null })).toBe(false)
    expect(terminalOnDevice(null)).toBe(false)
  })
  it('never with „Карти на ръка“ on: the seller types the sum on the bank terminal (Ботев, DP-150MX)', () => {
    expect(terminalOnDevice({ card_terminal: true, card_manual: true, model: 'DP-150MX' })).toBe(false)
    expect(terminalOnDevice({ card_terminal: false, card_manual: true, model: 'DP-150MX' })).toBe(false)
    expect(terminalOnDevice({ card_terminal: true, card_manual: false, model: 'DP-150MX' })).toBe(true)
  })
})

describe('buildReceiptRequest with the card slip', () => {
  it('puts the slip after the payment (footer comments)', () => {
    const r = buildReceiptRequest({
      unp: 'DA028030-0001-0000001',
      lines: [{ name: 'Маска', quantity: 1, unitPrice: 0.5, vatGroup: 'Б' }],
      payment: 'card',
      comments: ['ПЛАЩАНЕ С КАРТА', 'AC B2DUJV\tRRN 1', ''],
    })
    expect(r.items.slice(1)).toEqual([{ type: 'footer-comment', text: '-'.repeat(34) }, { type: 'footer-comment', text: 'ПЛАЩАНЕ С КАРТА'.padEnd(34) }, { type: 'footer-comment', text: 'AC B2DUJV RRN 1'.padEnd(34) }])
    expect(r.payments).toEqual([{ amount: 0.5, paymentType: 'card' }])
  })
})

describe('the store text at the end of the receipt', () => {
  it('cleans a line: no control characters or #, single spaces, at most 34', () => {
    expect(cleanFooterLine('  Благодарим\tВи!  ')).toBe('Благодарим Ви!')
    expect(cleanFooterLine('#промо#')).toBe('промо')
    expect(cleanFooterLine('x'.repeat(50))).toHaveLength(34)
  })
  it('centers the lines, keeps gaps inside, drops empty ends and extra lines', () => {
    const out = receiptFooterLines({ lines: ['', 'Благодарим Ви!', '', 'www.zonapharm.com', '', '6', '7'] })
    expect(out.map(l => l.trim())).toEqual(['Благодарим Ви!', '', 'www.zonapharm.com'])
    expect(out[0]).toBe(' '.repeat(10) + 'Благодарим Ви!')
  })
  it('puts the seller first only when switched on and the name is known', () => {
    expect(receiptFooterLines({ lines: ['Благодарим Ви!'], sellerLine: true, sellerName: 'Мария' }).map(l => l.trim()))
      .toEqual(['Обслужи Ви: Мария', 'Благодарим Ви!'])
    expect(receiptFooterLines({ lines: [], sellerLine: true, sellerName: '' })).toEqual([])
    expect(receiptFooterLines({ lines: null, sellerLine: false, sellerName: 'Мария' })).toEqual([])
  })
  it('prints after the payment, and after the card data with its own line', () => {
    const lines = [{ name: 'Маска', quantity: 1, unitPrice: 0.5, vatGroup: 'Б' as const }]
    const cash = buildReceiptRequest({ unp: UNP, lines, payment: 'cash', footer: receiptFooterLines({ lines: ['Благодарим Ви!', '', 'Лек ден'] }) })
    expect(cash.items.slice(1).map(i => (i as { text: string }).text)).toEqual([
      '-'.repeat(34), centerLine('Благодарим Ви!').padEnd(34), ' '.repeat(34), centerLine('Лек ден').padEnd(34),
    ])
    const card = buildReceiptRequest({ unp: UNP, lines, payment: 'card', comments: ['ПЛАЩАНЕ С КАРТА'], footer: ['Благодарим'] })
    expect(card.items.slice(1).map(i => (i as { text: string }).text.trim())).toEqual(['-'.repeat(34), 'ПЛАЩАНЕ С КАРТА', '-'.repeat(34), 'Благодарим'])
    const plain = buildReceiptRequest({ unp: UNP, lines, payment: 'cash', footer: [] })
    expect(plain.items).toHaveLength(1)
  })
})
