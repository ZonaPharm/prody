import { describe, expect, it } from 'vitest'
import { changeText, correctionChanges, correctionError, recorded, type CorrectionLine } from './receipt-correction'

const lines: CorrectionLine[] = [
  { id: 'a', name: 'Крем', qty: 10, received_qty: 1 },
  { id: 'b', name: 'Чай', qty: 6, received_qty: null },
]

describe('correctionChanges', () => {
  it('the Бургас case: recorded 1 of 10, really 9 came', () => {
    const r = correctionChanges(lines, { a: '9' })
    expect(r.error).toBeNull()
    expect(r.changes).toEqual([{ line_id: 'a', name: 'Крем', sent: 10, from: 1, to: 9, delta: 8 }])
  })

  it('empty and unchanged fields are left out; a line accepted in full counts as all of it', () => {
    expect(recorded(lines[1])).toBe(6)
    expect(correctionChanges(lines, { a: '1', b: '6' }).changes).toEqual([])
    expect(correctionChanges(lines, { b: '4' }).changes[0]).toMatchObject({ from: 6, to: 4, delta: -2 })
  })

  it('refuses more than was sent and non-numbers', () => {
    expect(correctionChanges(lines, { a: '11' }).error).toMatch(/изпратени са 10/)
    expect(correctionChanges(lines, { a: '2.5' }).error).toMatch(/цяло число/)
    expect(correctionChanges(lines, { a: '-1' }).error).toMatch(/цяло число/)
  })
})

describe('changeText', () => {
  it('says both numbers and what happens to the stock', () => {
    expect(changeText({ line_id: 'a', name: 'Крем', sent: 10, from: 1, to: 9, delta: 8 }, 'Бургас'))
      .toBe('Получени 1 → 9 от 10 (липсват 1). 8 бр. се връщат в наличността на Бургас.')
    expect(changeText({ line_id: 'a', name: 'Крем', sent: 10, from: 1, to: 10, delta: 9 }, 'Бургас'))
      .toBe('Получени 1 → 10 от 10 (всички са дошли). 9 бр. се връщат в наличността на Бургас.')
    expect(changeText({ line_id: 'b', name: 'Чай', sent: 6, from: 6, to: 4, delta: -2 }, 'Ботев'))
      .toBe('Получени 6 → 4 от 6 (липсват 2). 2 бр. излизат от наличността на Ботев.')
  })
})

describe('correctionError', () => {
  it('needs a change and a reason', () => {
    const c = correctionChanges(lines, { a: '9' }).changes
    expect(correctionError([], 'причина')).toMatch(/Няма промяна/)
    expect(correctionError(c, ' ')).toMatch(/защо/)
    expect(correctionError(c, 'грешно въведено')).toBeNull()
  })
})
