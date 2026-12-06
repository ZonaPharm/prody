import { describe, expect, it } from 'vitest'
import { DEFAULT_LABEL_OPTIONS as D, PT_SIZES } from './options'
import { faceSize, fitProblems, fullLabelFit, priceLabelFit } from './fit'
import { SHEET_PRESETS, labelMetrics } from './sheet'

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

describe('font sizes in pt, bold and placement', () => {
  const t = { name: 'Хидратиращ крем с алое вера 50 мл', description: 'Лек дневен крем за суха и чувствителна кожа. '.repeat(3), code: '3800000000001', priceText: '12,50 €' }
  const W = 63.5, H = 38.1

  it('uses a size chosen in pt as it is, whatever the general text size', () => {
    const f = fullLabelFit(t, { ...D, namePt: 12, descPt: 7, pricePt: 14, textSize: 1 }, W, H)
    expect([f.namePt, f.descPt, f.pricePt]).toEqual([12, 7, 14])
  })

  it('fits fewer characters in a bigger font and in bold', () => {
    const small = fullLabelFit(t, { ...D, descPt: 6 }, W, H).description.max
    const big = fullLabelFit(t, { ...D, descPt: 9 }, W, H).description.max
    const bold = fullLabelFit(t, { ...D, descPt: 6, descBold: true }, W, H).description.max
    expect(big).toBeLessThan(small)
    expect(bold).toBeLessThan(small)
    const name = fullLabelFit(t, { ...D, nameBold: false }, W, H).name.max
    expect(name).toBeGreaterThan(fullLabelFit(t, D, W, H).name.max)
  })

  it('moving the name down or the gaps apart leaves less room for the description', () => {
    const base = fullLabelFit(t, D, W, H)
    const down = fullLabelFit(t, { ...D, nameShift: 3 }, W, H)
    const apart = fullLabelFit(t, { ...D, nameGap: 3, priceGap: 3 }, W, H)
    expect(down.padTop).toBeCloseTo(base.pad + 3)
    expect(down.descLines).toBeLessThan(base.descLines)
    expect(apart.descLines).toBeLessThan(base.descLines)
    expect(apart.descGap).toBeCloseTo(base.gap + 3)
    // Up and closer never go below nothing.
    const up = fullLabelFit(t, { ...D, nameShift: -3, nameGap: -2, priceGap: -2 }, W, H)
    expect([up.padTop, up.descGap, up.priceGap]).toEqual([0, 0, 0])
    expect(up.descLines).toBeGreaterThanOrEqual(base.descLines)
  })

  it('says when the price is wider than the label, or the rest higher than it', () => {
    const wide = fullLabelFit({ ...t, priceText: '1234,50 €' }, { ...D, pricePt: 28 }, 38, 21.2)
    expect(wide.priceFits).toBe(false)
    expect(fitProblems(wide, { ...D, pricePt: 28 }).map(p => p.field)).toContain('price')
    const tall = fullLabelFit(t, { ...D, namePt: 24, nameLines: 3 }, 38, 21.2)
    expect(tall.heightFits).toBe(false)
    expect(fitProblems(tall, { ...D, namePt: 24, nameLines: 3 }).map(p => p.field)).toContain('height')
    expect(fitProblems(fullLabelFit(t, D, W, H), D).filter(p => p.field === 'price' || p.field === 'height')).toEqual([])
  })

  it('on every sheet, turned or not, at every size: counts are sane and grow no bigger with the font', () => {
    for (const p of SHEET_PRESETS) {
      for (const rotate of [0, 90] as const) {
        const { w, h } = faceSize(p.layout.width, p.layout.height, rotate)
        let lastMax = Infinity
        for (const pt of PT_SIZES) {
          const o = { ...D, rotate, descPt: pt }
          const f = fullLabelFit(t, o, w, h)
          expect(f.description.max).toBeGreaterThanOrEqual(0)
          expect(f.description.max).toBeLessThanOrEqual(lastMax)
          lastMax = f.description.max
          // The lines given to the description stay inside the label.
          expect(f.fixedHeight + f.descGap + f.descLines * f.descPt * (25.4 / 72) * 1.15).toBeLessThanOrEqual(h + 0.2 + (f.heightFits ? 0 : Infinity))
          // Whatever does not fit is said.
          const fields = fitProblems(f, o).map(x => x.field)
          if (!f.description.fits) expect(fields).toContain('description')
          if (!f.heightFits) expect(fields).toContain('height')
        }
      }
    }
  })

  it('a „Само цена“ sticker takes chosen sizes too and says when the price is too wide', () => {
    const auto = priceLabelFit('Шампоан', '9,90 €', D, 19, 21.2)
    const big = priceLabelFit('Шампоан', '9,90 €', { ...D, pricePt: 28 }, 19, 21.2)
    expect(big.pricePt).toBe(28)
    expect(auto.priceFits).toBe(true)
    expect(big.priceFits).toBe(false)
    expect(priceLabelFit('Шампоан', '9,90 €', { ...D, namePt: 8 }, 19, 21.2).namePt).toBe(8)
  })
})

describe('the importer line', () => {
  const t = { name: 'Хидратиращ крем с алое вера 50 мл', description: 'Лек дневен крем за суха и чувствителна кожа. '.repeat(3), code: '3800000000001', priceText: '12,50 €' }
  const W = 63.5, H = 38.1
  const imp = 'Вносител: Арома ЕООД, София'

  it('takes its room from the description, the same wherever it is put', () => {
    const base = fullLabelFit(t, D, W, H)
    expect(base.importerLines).toBe(0)
    const all = (['top', 'afterName', 'beforeCode', 'bottom'] as const).map(importerPos => fullLabelFit({ ...t, importer: imp }, { ...D, importer: true, importerPos }, W, H))
    for (const f of all) {
      expect(f.importerLines).toBe(1)
      expect(f.importer.fits).toBe(true)
      expect(f.descLines).toBeLessThan(base.descLines)
      expect(f.descLines).toBe(all[0].descLines)
    }
  })

  it('says when the importer is too long for two lines', () => {
    const o = { ...D, importer: true }
    const f = fullLabelFit({ ...t, importer: 'Вносител: ' + 'Много дълго име на фирма вносител ООД, '.repeat(4) }, o, 38, 21.2)
    expect(f.importerLines).toBe(2)
    expect(f.importer.fits).toBe(false)
    expect(fitProblems(f, o).map(p => p.field)).toContain('importer')
  })

  it('on every sheet and turn, an importer that is on still leaves the counts sane', () => {
    for (const p of SHEET_PRESETS) {
      for (const rotate of [0, 90] as const) {
        const { w, h } = faceSize(p.layout.width, p.layout.height, rotate)
        const o = { ...D, rotate, importer: true }
        const without = fullLabelFit(t, o, w, h)
        const withIt = fullLabelFit({ ...t, importer: imp }, o, w, h)
        expect(withIt.descLines).toBeLessThanOrEqual(without.descLines)
        expect(withIt.fixedHeight).toBeGreaterThan(without.fixedHeight)
        const fields = fitProblems(withIt, o).map(x => x.field)
        if (!withIt.heightFits) expect(fields).toContain('height')
        if (!withIt.importer.fits) expect(fields).toContain('importer')
      }
    }
  })
})
