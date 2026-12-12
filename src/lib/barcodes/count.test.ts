import { describe, it, expect } from 'vitest'
import { countOf, countProgress, countScan, countText, type CountRow } from './count'

const krem: CountRow = { id: 'r1', name: 'Крем', expected: 2, codes: { barcode: '4006381333931', internal_barcode: '2000000000015' } }
const chai: CountRow = { id: 'r2', name: 'Чай', expected: 1, codes: { barcode: null, internal_barcode: '2000000000022' } }

describe('countScan', () => {
  it('counts one piece of the row with that product', () => {
    expect(countScan([krem, chai], {}, '4006381333931')).toEqual({ kind: 'counted', row: krem, count: 1, complete: false })
    expect(countScan([krem, chai], { r1: 1 }, '2000000000015')).toEqual({ kind: 'counted', row: krem, count: 2, complete: true })
  })
  it('says one too many', () => {
    expect(countScan([krem, chai], { r1: 2 }, '4006381333931')).toEqual({ kind: 'over', row: krem, count: 3 })
  })
  it('says when the product is not in the list', () => {
    expect(countScan([krem, chai], {}, ' 5555555555555 ')).toEqual({ kind: 'not_in_list', code: '5555555555555' })
  })
  it('fills rows of the same product one after another', () => {
    const second: CountRow = { ...krem, id: 'r3', expected: 1 }
    expect(countScan([krem, second], { r1: 2 }, '4006381333931')).toMatchObject({ kind: 'counted', row: second, count: 1, complete: true })
    expect(countScan([krem, second], { r1: 2, r3: 1 }, '4006381333931')).toMatchObject({ kind: 'over', row: second, count: 2 })
  })
  it('takes a row ticked by hand as full', () => {
    const ticked = { ...krem, ticked: true }
    expect(countOf(ticked, {})).toBe(2)
    expect(countScan([ticked], {}, '4006381333931')).toEqual({ kind: 'over', row: ticked, count: 3 })
  })
})

describe('countProgress', () => {
  it('adds up pieces, extra pieces not counted', () => {
    expect(countProgress([krem, chai], { r1: 5 })).toEqual({ counted: 2, expected: 3 })
    expect(countProgress([krem, { ...chai, ticked: true }], { r1: 1 })).toEqual({ counted: 2, expected: 3 })
  })
})

describe('countText', () => {
  it('reads well', () => {
    expect(countText(7, 10)).toBe('Сканирани 7 от 10')
    expect(countText(11, 10)).toBe('Сканирани 11 от 10 · 1 в повече')
  })
})
