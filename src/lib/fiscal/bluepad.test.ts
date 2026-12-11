import { describe, expect, it } from 'vitest'
import { CMD, RECEIPT_TAGS, cardSlipLines, readReceiptData, tlvText, decodeFrames, encodeFrame, purchaseData, readEvent, readInfo, readPaymentResult, toCents, toHex } from './bluepad'

// Bytes from the USB capture of Mistral paying 0,50 € on the BluePad-50 Plus (05.12.2026).
const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map(b => parseInt(b, 16)))
const CAP = {
  info: '3e010000003f',
  infoReply: '3e00000038120f2501014441544543532050415900000000000031393033424236390000000001e664d23f3e1bd20000020153435233626c3547504500d4',
  status: '3e40000001037c',
  statusReply: '3e00000002040038',
  end: '3e3d0000010301',
  ack: '3e000000003e',
  purchase: '3e3d00000d01019a0326120581040000003211',
  event: '3e0b0000068200c102001567',
  result: '3e0e00003401df050400000000df0604000000008104000000329f410400001780df070c363333393131363933313432df0806423244554a5680',
  receiptTags: '3e3d0000520281849a5f209f049f069f169f1c9f219f269f41df00df01df02df03df04df05df06df07df08df09df0adf10df12df19df23df25df27df28df29df2edf2fdf30df31df60df61df62df63df79df7ddf7edf7f88',
}

describe('BluePad frames', () => {
  it('builds exactly the frames Mistral sent', () => {
    expect(toHex(encodeFrame(CMD.info))).toBe(CAP.info)
    expect(toHex(encodeFrame(CMD.status, [0x03]))).toBe(CAP.status)
    expect(toHex(encodeFrame(CMD.transaction, [0x03]))).toBe(CAP.end)
    expect(toHex(encodeFrame(CMD.transaction, purchaseData(50, { year: 2026, month: 12, day: 5 })))).toBe(CAP.purchase)
    expect(toHex(encodeFrame(CMD.transaction, RECEIPT_TAGS))).toBe(CAP.receiptTags)
  })

  it('reads frames however the USB chunks them', () => {
    const all = hex(CAP.ack + CAP.event + CAP.result)
    const a = decodeFrames(all.subarray(0, 9))
    expect(a.frames.map(f => f.cmd)).toEqual([CMD.reply])
    const b = decodeFrames(Uint8Array.from([...a.rest, ...all.subarray(9)]))
    expect(b.frames.map(f => f.cmd)).toEqual([CMD.event, CMD.result])
    expect(b.rest.length).toBe(0)
    expect(b.bad).toBe(0)
  })

  it('skips noise and a frame with a wrong checksum', () => {
    const broken = hex(CAP.event)
    broken[broken.length - 1] ^= 1
    const out = decodeFrames(Uint8Array.from([0x00, 0x11, ...broken, ...hex(CAP.ack)]))
    expect(out.frames.map(f => f.cmd)).toEqual([CMD.reply])
    expect(out.bad).toBe(1)
  })

  it('keeps an unfinished frame for the next read', () => {
    const out = decodeFrames(hex(CAP.result).subarray(0, 20))
    expect(out.frames).toEqual([])
    expect(out.rest.length).toBe(20)
  })
})

describe('BluePad data', () => {
  it('reads the terminal name and serial', () => {
    const f = decodeFrames(hex(CAP.infoReply)).frames[0]
    expect(readInfo(f.data)).toEqual({ name: 'DATECS PAY', serial: '1903BB69' })
  })

  it('reads the status number of an event', () => {
    expect(readEvent(decodeFrames(hex(CAP.event)).frames[0].data)).toBe(0x15)
  })

  it('reads the approved 0,50 € payment', () => {
    const f = decodeFrames(hex(CAP.result)).frames[0]
    expect(readPaymentResult(f.data, 50)).toEqual({ approved: true, amount: 50, code: 0, rrn: '633911693142', authCode: 'B2DUJV', seq: 0x1780, seqText: '001780' })
  })

  it('is not approved when the amount differs from what was asked', () => {
    const f = decodeFrames(hex(CAP.result)).frames[0]
    expect(readPaymentResult(f.data, 51).approved).toBe(false)
  })

  it('is not approved with a non-zero DF05 or without an authorization code', () => {
    const data = decodeFrames(hex(CAP.result)).frames[0].data.slice()
    const withCode = data.slice(); withCode[7] = 0x05
    expect(readPaymentResult(withCode, 50)).toMatchObject({ approved: false, code: 5 })
    const noAuth = data.slice(0, data.length - 8)
    expect(readPaymentResult(noAuth, 50).approved).toBe(false)
    const otherLead = data.slice(); otherLead[0] = 0x00
    expect(readPaymentResult(otherLead, 50).approved).toBe(false)
  })

  it('turns euros into whole cents and refuses nonsense', () => {
    expect(toCents(0.5)).toBe(50)
    expect(toCents(12.345)).toBe(1235)
    expect(toCents(19.99)).toBe(1999)
    expect(() => toCents(0)).toThrow()
    expect(() => toCents(-1)).toThrow()
    expect(() => toCents(NaN)).toThrow()
  })
})

describe('card slip on the fiscal receipt', () => {
  // The tail of the terminal's receipt data from the capture (cp1251 text tags).
  const tail = hex('df3005d1ced4c8df' + 'df310cc7cecdc0d4c0d0cc20cecec4' + 'df600400000002' + 'df61020147' + 'df62024331')
  it('reads cp1251 text from the terminal', () => {
    const tags = readReceiptData(tail)
    expect(tlvText(tags.get('DF30'))).toBe('СОФИЯ')
    expect(tlvText(tags.get('DF31'))).toBe('ЗОНАФАРМ ООД')
    expect(tlvText(tags.get('DF60'))).toBeNull()
  })

  it('also reads it after a status byte', () => {
    const tags = readReceiptData(Uint8Array.from([0x01, ...tail]))
    expect(tlvText(tags.get('DF31'))).toBe('ЗОНАФАРМ ООД')
  })

  // A real payment of 0,30 € in Заимов (05.12.2026 18:48), copied from the till.
  const REAL = {
    result: '01df050400000000df06040000000081040000001e9f410400001784df070c363333393131373730373536df0806524b5a4e4949',
    receipt: '81040000001e8407a00000000410109a032612055f2002202f9f0607a00000000410109f160f3938383030313331363830303030309f1c0850383031303233339f21031848489f2608de14d776e08ea4279f410400001784df00104445424954204d415354455243415244df050400000000df060400000000df070c363333393131373730373536df0806524b5a4e4949df090400000000df0a102a2a2a2a2a2a2a2a2a2a2a2a35383035df100101df12020000df23020000df25020001df2703455552df28042b333539df290431303030df2e0fc7cecdc0d4c0d0cc20c7c0c8cccec2df2f15c1d3cb2e20dfcdd1cace20d1c0cadac7cec2203534df3005d1ced4c8dfdf310cc7cecdc0d4c0d0cc20cecec4df600400000002df61020147df62024331df79020003',
  }

  it('prints everything Mistral prints, without the stars, from a real payment', () => {
    const result = readPaymentResult(hex(REAL.result), 30)
    expect(result.approved).toBe(true)
    const lines = cardSlipLines(result, readReceiptData(hex(REAL.receipt)))
    expect(lines.some(l => l.includes('***') && !l.startsWith('Карта'))).toBe(false)
    expect(lines.map(l => l.trimEnd())).toEqual([
      '           ЗОНАФАРМ ООД',
      'СОФИЯ',
      'БУЛ. ЯНСКО САКЪЗОВ 54',
      '1000',
      'ЗОНАФАРМ ЗАИМОВ',
      '+359',
      '-'.repeat(34),
      'NO 001784       Терминал: P8010233',
      'DEBIT MASTERCARD',
      'Карта: ************5805',
      'PAYPASS Contactless',
      'ПОКУПКА',
      'СУМА                      EUR 0.30',
      '      НЕ СЕ ИЗИСКВА ПОДПИС!',
      'AC RKZNII        RRN# 633911770756',
      '0327 / 988001316800000 / C1',
      'AID A0000000041010',
      'DE14D776E08EA427',
      '05/12/2026                18:48:48',
    ])
  })

  it('pads every line to the same width, so the device\'s right # lines up', () => {
    const result = readPaymentResult(hex(REAL.result), 30)
    const lines = cardSlipLines(result, readReceiptData(hex(REAL.receipt)))
    for (const l of lines) expect(l.length).toBe(34)
    const bare = cardSlipLines(result, null, { now: new Date(2026, 11, 5, 17, 41) })
    for (const l of bare) expect(l.length).toBe(34)
  })

  it('prints the store phone when the terminal has only the country code', () => {
    const result = readPaymentResult(hex(REAL.result), 30)
    const tags = readReceiptData(hex(REAL.receipt))
    const t = (o: { storePhone?: string | null }) => cardSlipLines(result, tags, o).map(l => l.trimEnd())
    expect(t({ storePhone: '02 123 4567' })).toContain('02 123 4567')
    expect(t({ storePhone: '02 123 4567' })).not.toContain('+359')
    expect(t({ storePhone: null })).toContain('+359')
    expect(t({ storePhone: '  ' })).toContain('+359')
  })

  it('still prints the essentials without receipt data', () => {
    const result = readPaymentResult(decodeFrames(hex(CAP.result)).frames[0].data, 50)
    const lines = cardSlipLines(result, null, { now: new Date(2026, 11, 5, 17, 41) })
    const t = lines.map(l => l.trimEnd())
    expect(t[0]).toBe('ПЛАЩАНЕ С КАРТА')
    expect(t).toContain('ПОКУПКА')
    expect(t).toContain('AC B2DUJV        RRN# 633911693142')
    expect(t).toContain('NO 001780')
    expect(t.at(-1)).toBe('05/12/2026                   17:41')
  })
})
