import { describe, expect, it } from 'vitest'
import { moreSettingsChanged, DEFAULT_LABEL_OPTIONS, GAP_RANGE, hasSections, importerLine, importerSuggestions, labelBodyText, labelOptionsOf, labelOptionsToStore, mmText, ptText, sheetIdOfLayout, sheetShortName, textScale } from './options'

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
    expect(sheetIdOfLayout({ cols: 5, rows: 13, width: 38.1, height: 21.2 })).toBe('5x13')
    expect(sheetIdOfLayout({ cols: 6, rows: 6, width: 30, height: 30 })).toBeNull()
  })
  it('tells the two sheets with 21 labels apart, by name and by size', () => {
    expect(sheetShortName('3x7')).toBe('21 на лист (63,5 × 38,1 мм, обло)')
    expect(sheetShortName('3x7-70')).toBe('21 на лист (70 × 42,3 мм)')
    expect(sheetIdOfLayout({ cols: 3, rows: 7, width: 63, height: 38 })).toBe('3x7')
    expect(sheetIdOfLayout({ cols: 3, rows: 7, width: 69.5, height: 42.3 })).toBe('3x7-70')
    expect(labelOptionsOf({ sheet: '3x7-70' }).sheet).toBe('3x7-70')
  })
  it('scales the text', () => {
    expect(textScale(-1)).toBeLessThan(1)
    expect(textScale(0)).toBe(1)
    expect(textScale(1)).toBeGreaterThan(1)
  })
})

describe('shop texts on the label', () => {
  it('are off by default, read and stored only when on', () => {
    expect(DEFAULT_LABEL_OPTIONS.usage || DEFAULT_LABEL_OPTIONS.ingredients || DEFAULT_LABEL_OPTIONS.warnings).toBe(false)
    const o = labelOptionsOf({ ingredients: true, warnings: 'yes' })
    expect(o.ingredients).toBe(true)
    expect(o.warnings).toBe(false)
    expect(labelOptionsToStore(o)).toEqual({ ingredients: true })
    expect(hasSections(o)).toBe(true)
    expect(hasSections(DEFAULT_LABEL_OPTIONS)).toBe(false)
  })

  it('come after the description with a prefix, empty ones and unchosen ones left out', () => {
    const t = { description: 'Нощен  крем.', usage: 'Вечер.', ingredients: 'Aqua,\nGlycerin.', warnings: '' }
    expect(labelBodyText(t, DEFAULT_LABEL_OPTIONS)).toBe('Нощен крем.')
    expect(labelBodyText(t, { ...DEFAULT_LABEL_OPTIONS, ingredients: true, warnings: true }))
      .toBe('Нощен крем. Състав: Aqua, Glycerin.')
    expect(labelBodyText(t, { ...DEFAULT_LABEL_OPTIONS, description: false, usage: true })).toBe('Употреба: Вечер.')
  })
})

describe('fonts and placement', () => {
  it('are automatic and centred by default, and nothing of them is stored then', () => {
    const o = labelOptionsOf({})
    expect([o.namePt, o.descPt, o.pricePt, o.align, o.nameShift, o.nameGap, o.priceGap]).toEqual([null, null, null, 'center', 0, 0, 0])
    expect([o.nameBold, o.descBold, o.priceBold]).toEqual([true, false, true])
    expect(labelOptionsToStore(o)).toEqual({})
  })

  it('take only the sizes on offer and moves in half millimetres within the limits', () => {
    const o = labelOptionsOf({ namePt: 12, descPt: 13, pricePt: '7.5', align: 'left', nameShift: 1.26, nameGap: -9, priceGap: 'x', descBold: true })
    expect(o.namePt).toBe(12)
    expect(o.descPt).toBeNull()
    expect(o.pricePt).toBe(7.5)
    expect(o.align).toBe('left')
    expect(o.nameShift).toBe(1.5)
    expect(o.nameGap).toBe(GAP_RANGE.min)
    expect(o.priceGap).toBe(0)
    expect(labelOptionsOf({ align: 'justify' }).align).toBe('center')
    expect(labelOptionsToStore(o)).toEqual({ namePt: 12, pricePt: 7.5, align: 'left', nameShift: 1.5, nameGap: GAP_RANGE.min, descBold: true })
  })

  it('writes sizes and moves the Bulgarian way', () => {
    expect(ptText(7.5)).toBe('7,5 pt')
    expect(ptText(12)).toBe('12 pt')
    expect(mmText(0)).toBe('0')
    expect(mmText(1.5)).toBe('+1,5 мм')
    expect(mmText(-0.5)).toBe('−0,5 мм')
  })
})

describe('importer', () => {
  it('is off by default, above the barcode when on, and only a known place is taken', () => {
    expect([DEFAULT_LABEL_OPTIONS.importer, DEFAULT_LABEL_OPTIONS.importerPos]).toEqual([false, 'beforeCode'])
    expect(labelOptionsOf({ importer: true, importerPos: 'top' })).toMatchObject({ importer: true, importerPos: 'top' })
    expect(labelOptionsOf({ importer: 'yes', importerPos: 'middle' })).toMatchObject({ importer: false, importerPos: 'beforeCode' })
    expect(labelOptionsToStore(labelOptionsOf({ importer: true, importerPos: 'bottom' }))).toEqual({ importer: true, importerPos: 'bottom' })
  })

  it('prints as „Вносител: …“ once, also when typed with the word', () => {
    expect(importerLine(' Арома   ЕООД, София ')).toBe('Вносител: Арома ЕООД, София')
    expect(importerLine('Вносител: Арома ЕООД')).toBe('Вносител: Арома ЕООД')
    expect(importerLine('ВНОСИТЕЛ Арома')).toBe('Вносител: Арома')
    expect(importerLine('  ')).toBe('')
    expect(importerLine(null)).toBe('')
  })

  it('suggests each importer once, the most used first, as most often written', () => {
    const rows = [
      { importer: 'Арома ЕООД' }, { importer: 'арома  ЕООД' }, { importer: 'Арома ЕООД' },
      { importer: 'Панацея' }, { importer: null }, { importer: ' ' }, { importer: 'Билка' }, { importer: 'Билка' },
    ]
    expect(importerSuggestions(rows)).toEqual(['Арома ЕООД', 'Билка', 'Панацея'])
    expect(importerSuggestions(rows, 1)).toEqual(['Арома ЕООД'])
  })
})

describe('„Още настройки“', () => {
  it('counts only what is under it, not the main choices', () => {
    expect(moreSettingsChanged(DEFAULT_LABEL_OPTIONS)).toBe(0)
    expect(moreSettingsChanged({ ...DEFAULT_LABEL_OPTIONS, sheet: '3x7', barcode: false, nameLines: 3 })).toBe(0)
    expect(moreSettingsChanged({ ...DEFAULT_LABEL_OPTIONS, extra: 'Само външно', rotate: 90, namePt: 9 })).toBe(3)
    // where the importer goes counts only while the importer is on
    expect(moreSettingsChanged({ ...DEFAULT_LABEL_OPTIONS, importerPos: 'bottom' })).toBe(0)
    expect(moreSettingsChanged({ ...DEFAULT_LABEL_OPTIONS, importer: true, importerPos: 'bottom' })).toBe(2)
  })
})
