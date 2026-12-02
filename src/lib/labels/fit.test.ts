import { describe, expect, it } from 'vitest'
import { DEFAULT_LABEL_OPTIONS as D } from './options'
import { faceSize, fitProblems, fullLabelFit, priceLabelFit } from './fit'
import { labelMetrics } from './sheet'

const t = { name: 'Крем', description: 'Лек дневен крем.', code: '2000000000015', priceText: '12,50 €' }

describe('fullLabelFit', () => {
  it('with the default settings lays the label out as before', () => {
    for (const [w, h] of [[70, 37], [38, 21.2], [63.5, 38.1]]) {
      const m = labelMetrics(w, h, true)
      const f = fullLabelFit(t, D, w, h)
      expect([f.pad, f.namePt, f.descPt, f.descLines, f.barH, f.codePt, f.pricePt, f.nameLines]).toEqual([m.pad, m.namePt, m.descPt, m.descLines, m.barH, m.codePt, m.pricePt, 2])
    }
  })

  it('gives the description the room of what is left off', () => {
    const base = fullLabelFit(t, D, 63.5, 38.1)
    const noCode = fullLabelFit(t, { ...D, barcode: false }, 63.5, 38.1)
    const noPrice = fullLabelFit(t, { ...D, price: false }, 63.5, 38.1)
    const oneLine = fullLabelFit(t, { ...D, nameLines: 1 }, 63.5, 38.1)
    expect(noCode.descLines).toBeGreaterThan(base.descLines)
    expect(noPrice.descLines).toBeGreaterThan(base.descLines)
    expect(oneLine.descLines).toBeGreaterThan(base.descLines)
    expect(noCode.barH).toBe(0)
  })

  it('takes room for the extra line and makes text bigger or smaller', () => {
    const base = fullLabelFit(t, D, 63.5, 38.1)
    const extra = fullLabelFit(t, { ...D, extra: 'Само за външна употреба' }, 63.5, 38.1)
    expect(extra.extraLines).toBe(1)
    expect(extra.descLines).toBeLessThan(base.descLines)
    expect(fullLabelFit(t, { ...D, textSize: 1 }, 63.5, 38.1).namePt).toBeGreaterThan(base.namePt)
    expect(fullLabelFit(t, { ...D, textSize: -1 }, 63.5, 38.1).namePt).toBeLessThan(base.namePt)
  })

  it('counts characters: a long description on a small label does not fit', () => {
    const long = { ...t, description: 'Хидратиращ крем за суха и чувствителна кожа с алое вера, витамин Е и масло от ший. '.repeat(3) }
    const big = fullLabelFit(long, D, 70, 37)
    const small = fullLabelFit(long, D, 38, 21.2)
    expect(small.description.max).toBeLessThan(big.description.max)
    expect(small.description.fits).toBe(false)
    expect(fitProblems(small).map(p => p.field)).toContain('description')
    expect(fitProblems(fullLabelFit(t, D, 70, 37))).toEqual([])
  })

  it('turned 90° the face is as wide as the cell is high', () => {
    expect(faceSize(38, 21.2, 90)).toEqual({ w: 21.2, h: 38 })
    expect(faceSize(38, 21.2, 270)).toEqual({ w: 21.2, h: 38 })
    expect(faceSize(38, 21.2, 0)).toEqual({ w: 38, h: 21.2 })
  })

  it('warns when the barcode gets too narrow to scan', () => {
    const narrow = fullLabelFit({ ...t, code: '2000000000015ABCDEFGH' }, D, 21.2, 38)
    expect(fitProblems(narrow).map(p => p.field)).toContain('barcode')
    expect(fitProblems(fullLabelFit(t, { ...D, barcode: false }, 21.2, 38)).map(p => p.field)).not.toContain('barcode')
  })
})

describe('priceLabelFit', () => {
  it('leaves the name off when set so', () => {
    expect(priceLabelFit('Крем', '1,00 €', { ...D, priceName: false }, 19, 21.2).showName).toBe(false)
    const withName = priceLabelFit('Крем', '1,00 €', D, 19, 21.2)
    expect(withName.showName).toBe(true)
    expect(withName.name.fits).toBe(true)
  })
})

describe('shop texts under the description', () => {
  const t = { name: 'Крем', description: 'Състав: Aqua, Glycerin, Tocopherol.', code: '', priceText: '1,00 €' }
  it('keep the text room with the description off, and say "Текстът" when it is cut', () => {
    const o = { ...D, description: false, ingredients: true }
    const f = fullLabelFit(t, o, 38, 21.2)
    expect(f.descLines).toBeGreaterThan(0)
    expect(f.description.used).toBe(t.description.length)
    const long = fullLabelFit({ ...t, description: 'а '.repeat(400) }, o, 38, 21.2)
    expect(fitProblems(long, o).find(p => p.field === 'description')?.text).toMatch(/^Текстът/)
  })
  it('with the description and every text off there is no room for it', () => {
    expect(fullLabelFit(t, { ...D, description: false }, 38, 21.2).descLines).toBe(0)
  })
})
