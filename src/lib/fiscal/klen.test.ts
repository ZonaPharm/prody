import { describe, expect, it } from 'vitest'
import { docsToRead, klenDate, parseDocHead, parseDocLine, parseLastDocNumber, readKlenDocument, slipDetails, klenSegments, klenPlainText, KlenInterrupted, type RawSend } from './klen'

describe('parseLastDocNumber', () => {
  it('reads the bare and the P, forms', () => {
    expect(parseLastDocNumber('0004514')).toBe(4514)
    expect(parseLastDocNumber('P,0004514')).toBe(4514)
    expect(parseLastDocNumber('F')).toBeNull()
    expect(parseLastDocNumber(undefined)).toBeNull()
  })
})

describe('klenDate', () => {
  it('reads the device formats', () => {
    expect(klenDate('05-12-26 18:20:11')).toBe('2026-12-05')
    expect(klenDate('05.12.2026 18:20')).toBe('2026-12-05')
    expect(klenDate('051226182011')).toBe('2026-12-05')
    expect(klenDate('2026-12-05T18:20:11')).toBe('2026-12-05')
    expect(klenDate('nonsense')).toBeNull()
    expect(klenDate(null)).toBeNull()
  })
})

describe('parseDocHead', () => {
  it('reads number, date, type and Z', () => {
    expect(parseDocHead('P,0004514,05-12-26 19:00:02,2,320')).toEqual({
      doc_number: 4514, doc_type: 'zreport', doc_datetime: '05-12-26 19:00:02', doc_date: '2026-12-05', z_number: 320,
    })
    expect(parseDocHead('P,4508,05-12-26 18:20:11,1,321')?.doc_type).toBe('sale')
    expect(parseDocHead('P,4510,05-12-26 18:30:00,8,')?.z_number).toBeNull()
    expect(parseDocHead('P,4511,x,X,1')?.doc_type).toBe('other')
  })
  it('is null for F', () => {
    expect(parseDocHead('F')).toBeNull()
    expect(parseDocHead(undefined)).toBeNull()
  })
})

describe('parseDocLine', () => {
  it('keeps commas in the text and drops trailing spaces', () => {
    expect(parseDocLine('P,Мед, 400 г          ')).toBe('Мед, 400 г')
    expect(parseDocLine('P,')).toBe('')
    expect(parseDocLine('P')).toBe('')
    expect(parseDocLine('F')).toBeNull()
  })
})

function fakeDevice(docs: Record<number, { head: string; lines: string[] }>, onSend?: (raw: string) => void): RawSend {
  let current: string[] = []
  return async raw => {
    onSend?.(raw)
    if (raw.startsWith('}0,')) {
      const n = Number(raw.split(',')[1])
      const d = docs[n]
      if (!d) return { ok: true, rawResponse: 'F' }
      current = [...d.lines]
      return { ok: true, rawResponse: d.head }
    }
    if (raw === '}1') {
      const l = current.shift()
      return { ok: true, rawResponse: l === undefined ? 'F' : `P,${l}` }
    }
    return { ok: false, error: 'unknown' }
  }
}

describe('readKlenDocument', () => {
  const docs = { 4508: { head: 'P,0004508,05-12-26 18:20:11,1,321', lines: ['    ЗОНАФАРМ ООД', 'Мед, 400 г     1 x 18.40   18.40 Б', 'ОБЩА СУМА      18.40', '', ''] } }

  it('reads every line and drops trailing blank lines', async () => {
    const doc = await readKlenDocument(fakeDevice(docs), 4508)
    expect(doc?.doc_number).toBe(4508)
    expect(doc?.lines).toEqual(['    ЗОНАФАРМ ООД', 'Мед, 400 г     1 x 18.40   18.40 Б', 'ОБЩА СУМА      18.40'])
  })

  it('never asks the device to print (option 3)', async () => {
    const sent: string[] = []
    await readKlenDocument(fakeDevice(docs, r => sent.push(r)), 4508)
    expect(sent.some(s => s.startsWith('}3'))).toBe(false)
    expect(sent[0]).toBe('}0,4508,0')
  })

  it('is null for a number the device does not have', async () => {
    expect(await readKlenDocument(fakeDevice(docs), 9999)).toBeNull()
  })

  it('throws the read away when the device printed in between', async () => {
    let calls = 0
    await expect(readKlenDocument(fakeDevice(docs), 4508, () => ++calls > 2)).rejects.toBeInstanceOf(KlenInterrupted)
  })
})

describe('docsToRead', () => {
  it('goes from the next number to the last, capped', () => {
    expect(docsToRead(4510, 4514, 50)).toEqual([4510, 4511, 4512, 4513, 4514])
    expect(docsToRead(4510, 4514, 2)).toEqual([4510, 4511])
    expect(docsToRead(null, 4514, 50)).toEqual([4514])
    expect(docsToRead(4515, 4514, 50)).toEqual([])
    expect(docsToRead(1, null, 50)).toEqual([])
  })
})

describe('slipDetails', () => {
  it('finds RRN, AC and the card in the slip lines', () => {
    expect(slipDetails(['NO 0327   Терминал: P8010233', 'Карта: ************5805', 'AC 123456     RRN# 534012345678'])).toEqual({
      rrn: '534012345678', ac: '123456', card: '************5805',
    })
    expect(slipDetails([])).toEqual({ rrn: null, ac: null, card: null })
  })
})

import { receiptFromRequest } from './klen'

describe('receiptFromRequest', () => {
  it('lists items, total, payment, slip and УНП', () => {
    const lines = receiptFromRequest({
      uniqueSaleNumber: 'DA028030-0001-0001001',
      items: [
        { text: 'Мед с прополис 400 г', quantity: 2, unitPrice: 9.2, taxGroup: 2 },
        { type: 'comment', text: 'RRN# 1234' },
      ],
      payments: [{ amount: 18.4, paymentType: 'card' }],
    }, { kind: 'sale', receiptNumber: '0004508', printedAt: '2026-12-05T16:20:11Z' })
    expect(lines[0]).toBe('ФИСКАЛЕН БОН')
    expect(lines).toContain('№ 0004508')
    expect(lines).toContain('Мед с прополис 400 г')
    expect(lines.some(l => /^\s+2 x 9\.20\s+18\.40 Б$/.test(l))).toBe(true)
    expect(lines.some(l => /^ОБЩА СУМА\s+18\.40 EUR$/.test(l))).toBe(true)
    expect(lines.some(l => /^КАРТА\s+18\.40$/.test(l))).toBe(true)
    expect(lines).toContain('#RRN# 1234#')
    expect(lines).toContain('УНП: DA028030-0001-0001001')
  })

  it('marks a сторно', () => {
    expect(receiptFromRequest({ items: [], payments: [] }, { kind: 'reversal' })[0]).toBe('СТОРНО')
  })
})

describe('double-width text in the КЛЕН copy', () => {
  it('takes the ^ marks off and keeps which characters are wide', () => {
    expect(klenSegments('^О^Б^Щ^А^ ^С^У^М^А^ ^Е^В^Р^О       ^1.^0^0')).toEqual([
      { text: 'ОБЩА СУМА ЕВРО', wide: true },
      { text: '       ', wide: false },
      { text: '1', wide: true },
      { text: '.', wide: false },
      { text: '00', wide: true },
    ])
    expect(klenPlainText('        ^Ф^И^С^К^А^Л^Е^Н^ ^Б^О^Н')).toBe('        ФИСКАЛЕН БОН')
  })
  it('leaves plain lines and a lone ^ at the end as they are', () => {
    expect(klenSegments('В БРОЙ ЕВРО   1.00')).toEqual([{ text: 'В БРОЙ ЕВРО   1.00', wide: false }])
    expect(klenPlainText('a^')).toBe('a^')
    expect(klenSegments('')).toEqual([])
  })
})
