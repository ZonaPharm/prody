import { describe, expect, it } from 'vitest'
import { DEFAULT_LABEL_OPTIONS, labelOptionsOf, labelOptionsToStore, sheetIdOfLayout, sheetShortName, textScale } from './options'

describe('labelOptionsOf', () => {
  it('gives the defaults for {}, null and junk', () => {
    expect(labelOptionsOf({})).toEqual(DEFAULT_LABEL_OPTIONS)
    expect(labelOptionsOf(null)).toEqual(DEFAULT_LABEL_OPTIONS)
    expect(labelOptionsOf([1, 2])).toEqual(DEFAULT_LABEL_OPTIONS)
    expect(labelOptionsOf('x')).toEqual(DEFAULT_LABEL_OPTIONS)
  })

  it('reads what is set and drops what is wrong', () => {
    const o = labelOptionsOf({ sheet: '5x13', barcode: false, rotate: 90, textSize: -1, nameLines: 3, extra: '  Само   за външна  ', priceName: false })
    expect(o).toMatchObject({ sheet: '5x13', barcode: false, rotate: 90, textSize: -1, nameLines: 3, extra: 'Само за външна', priceName: false, name: true })
    const bad = labelOptionsOf({ sheet: '9x9', barcode: 'no', rotate: 45, textSize: 5, nameLines: 7, extra: 3 })
    expect(bad).toEqual(DEFAULT_LABEL_OPTIONS)
  })

  it('cuts a too long extra line', () => {
    expect(labelOptionsOf({ extra: 'а'.repeat(200) }).extra).toHaveLength(80)
  })
})

describe('labelOptionsToStore', () => {
  it('keeps an untouched product at {}', () => {
    expect(labelOptionsToStore(DEFAULT_LABEL_OPTIONS)).toEqual({})
  })
  it('stores only what differs from the default', () => {
    expect(labelOptionsToStore({ ...DEFAULT_LABEL_OPTIONS, barcode: false, rotate: 270, sheet: '3x7' })).toEqual({ barcode: false, rotate: 270, sheet: '3x7' })
  })
})

describe('sheets and sizes', () => {
  it('names a sheet briefly and finds the sheet of a printer profile', () => {
    expect(sheetShortName('5x13')).toBe('65 на лист')
    expect(sheetShortName(null)).toBe('')
    expect(sheetIdOfLayout({ cols: 5, rows: 13 })).toBe('5x13')
    expect(sheetIdOfLayout({ cols: 2, rows: 2 })).toBeNull()
  })
  it('scales the text', () => {
    expect(textScale(-1)).toBeLessThan(1)
    expect(textScale(0)).toBe(1)
    expect(textScale(1)).toBeGreaterThan(1)
  })
})
