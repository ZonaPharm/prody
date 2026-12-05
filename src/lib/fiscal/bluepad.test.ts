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

  it('prints what the 0,50 € payment proved, each line fitting the device', () => {
    const result = readPaymentResult(decodeFrames(hex(CAP.result)).frames[0].data, 50)
    const tags = new Map<string, Uint8Array>([
      ['9F1C', hex('5038303130323333')],
      ['9F06', hex('a0000000041010')],
      ['9A', hex('261205')],
      ['9F21', hex('174146')],
    ])
    const lines = cardSlipLines(result, tags, { width: 30 })
    expect(lines).toEqual([
      'ПЛАЩАНЕ С КАРТА',
      'No 001780       Терм. P8010233',
      'Сума                  EUR 0.50',
      'AC B2DUJV     RRN 633911693142',
      'AID A0000000041010',
      '05/12/2026 17:41:46',
    ])
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(30)
  })

  it('still prints the essentials without receipt data', () => {
    const result = readPaymentResult(decodeFrames(hex(CAP.result)).frames[0].data, 50)
    const lines = cardSlipLines(result, null, { width: 30, now: new Date(2026, 11, 5, 17, 41) })
    expect(lines).toContain('AC B2DUJV     RRN 633911693142')
    expect(lines[1]).toBe('No 001780')
    expect(lines.at(-1)).toBe('05/12/2026 17:41')
  })
})
