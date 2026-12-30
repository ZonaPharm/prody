import { describe, expect, it } from 'vitest'
import { DEFAULT_LAYOUT, SHEET_PRESETS, correctSpread, labelMetrics, layoutError, paginate, perSheet, plainText, rememberedLayout, type SheetLayout } from './sheet'

const L: SheetLayout = { cols: 3, rows: 8, width: 70, height: 37, top: 0, left: 0, gapX: 0, gapY: 0, offsetX: 0, offsetY: 0 }

describe('sheet', () => {
  it('every preset fits on A4', () => {
    for (const p of SHEET_PRESETS) expect(layoutError(p.layout), p.id).toBeNull()
  })

  it('has every sheet printed on the Office1 box, from 1 to 65 a sheet; 24 stays the default', () => {
    expect(SHEET_PRESETS.map(p => [perSheet(p.layout), p.layout.width, p.layout.height])).toEqual([
      [1, 210, 297], [2, 210, 148], [4, 105, 148], [8, 105, 74], [15, 70, 50.8],
      [21, 63.5, 38.1], [21, 70, 42.3], [24, 70, 37], [40, 52.5, 29.7], [44, 48.3, 25.4], [65, 38, 21.2],
    ])
    expect(new Set(SHEET_PRESETS.map(p => p.id)).size).toBe(SHEET_PRESETS.length)
    expect(DEFAULT_LAYOUT).toMatchObject({ width: 70, height: 37 })
  })

  it('the sheets as wide as A4 start at the left edge, the measured ones 8 mm in', () => {
    const left = Object.fromEntries(SHEET_PRESETS.map(p => [p.id, p.layout.left]))
    expect(left).toEqual({ '1x1': 0, '1x2': 0, '2x2': 0, '2x4': 0, '3x5': 0, '3x7': 8, '3x7-70': 0, '3x8': 0, '4x10': 0, '4x11': 8, '5x13': 8 })
  })

  it('the sheets with no side margin are centred from top to bottom', () => {
    for (const { id, layout: l } of SHEET_PRESETS.filter(p => p.layout.left === 0)) {
      expect(l.top, id).toBeCloseTo((297 - l.rows * l.height) / 2, 5)
    }
  })

  it('63.5 × 38.1 mm has the numbers of the test print of 30.12.2026: 8 mm from the left, 2 mm between the columns', () => {
    const l = SHEET_PRESETS.find(p => p.id === '3x7')!.layout
    expect(l).toEqual({ cols: 3, rows: 7, width: 63.5, height: 38.1, top: 15.15, left: 8, gapX: 2, gapY: 0, offsetX: 0, offsetY: 0 })
  })

  it('no other built-in sheet has a gap between the labels', () => {
    for (const p of SHEET_PRESETS.filter(x => x.id !== '3x7')) {
      expect(p.layout.gapX, p.id).toBe(0)
      expect(p.layout.gapY, p.id).toBe(0)
    }
  })

  describe('rememberedLayout', () => {
    const now = SHEET_PRESETS.find(p => p.id === '3x7')!.layout
    const before = { ...now, left: 8, gapX: 0 }

    it('replaces the numbers released first on 30.12.2026 (7.25 and 2.5 mm) too', () => {
      expect(rememberedLayout('3x7', { ...now, left: 7.25, gapX: 2.5, offsetX: 1 })).toEqual({ ...now, offsetX: 1 })
    })

    it('replaces the built-in numbers of before 30.12.2026 with the corrected ones, keeping the offsets', () => {
      expect(rememberedLayout('3x7', { ...before, offsetX: 1.5, offsetY: -1 })).toEqual({ ...now, offsetX: 1.5, offsetY: -1 })
      const p44 = SHEET_PRESETS.find(p => p.id === '4x11')!.layout
      expect(rememberedLayout('4x11', { ...p44, width: 48.5 })).toEqual(p44)
    })

    it('keeps numbers set by hand', () => {
      expect(rememberedLayout('3x7', { ...before, left: 9 })).toEqual({ ...before, left: 9 })
    })

    it('fills in missing numbers and refuses an unknown sheet', () => {
      expect(rememberedLayout('3x7', { offsetX: 2 })).toEqual({ ...now, offsetX: 2 })
      expect(rememberedLayout('9x9', before)).toBeNull()
    })
  })

  it('65 a sheet is the Office1 paper as measured: 38 mm step, no gap, first label 8 mm from the left', () => {
    const l = SHEET_PRESETS.find(p => p.id === '5x13')!.layout
    expect(l).toMatchObject({ cols: 5, rows: 13, width: 38, height: 21.2, top: 10.7, left: 8, gapX: 0, gapY: 0 })
    const lefts = Array.from({ length: l.cols }, (_, c) => l.left + c * (l.width + l.gapX))
    expect(lefts).toEqual([8, 46, 84, 122, 160])
  })

  describe('correctSpread', () => {
    // A 65 sheet with a 2.5 mm gap between the columns (Avery L7651), as it was before.
    const p65: SheetLayout = { cols: 5, rows: 13, width: 38.1, height: 21.2, top: 10.7, left: 4.75, gapX: 2.5, gapY: 0, offsetX: 0, offsetY: 0 }
    const xOf = (l: SheetLayout, c: number) => l.left + c * (l.width + l.gapX) + l.width / 2
    const yOf = (l: SheetLayout, r: number) => l.top + r * (l.height + l.gapY) + l.height / 2

    it('65 a sheet, outer columns 1 mm outward: smaller gap, middle column stays put', () => {
      const f = correctSpread(p65, 1, 0)
      expect(f.gapX).toBeCloseTo(2, 5)
      expect(f.left).toBeCloseTo(5.75, 5)
      expect(f.width).toBe(p65.width)
      expect(xOf(f, 2)).toBeCloseTo(xOf(p65, 2), 5)
      expect(xOf(f, 0)).toBeCloseTo(xOf(p65, 0) + 1, 5)
      expect(xOf(f, 4)).toBeCloseTo(xOf(p65, 4) - 1, 5)
      expect(f.top).toBe(p65.top)
      expect(f.rows).toBe(p65.rows)
      expect(layoutError(f)).toBeNull()
    })

    it('inward drift widens the gap', () => {
      const f = correctSpread(p65, -0.5, 0)
      expect(f.gapX).toBeCloseTo(2.75, 5)
      expect(xOf(f, 0)).toBeCloseTo(xOf(p65, 0) - 0.5, 5)
      expect(layoutError(f)).toBeNull()
    })

    it('without a gap the label gets narrower, keeping its middle in place', () => {
      const f = correctSpread(DEFAULT_LAYOUT, 0.5, 0) // 24 a sheet: 3 × 70 mm, no gap
      expect(f.gapX).toBe(0)
      expect(f.width).toBeCloseTo(69.5, 5)
      expect(xOf(f, 1)).toBeCloseTo(xOf(DEFAULT_LAYOUT, 1), 5)
      expect(xOf(f, 2)).toBeCloseTo(xOf(DEFAULT_LAYOUT, 2) - 0.5, 5)
    })

    it('rows: 21 a sheet, top and bottom rows 1.5 mm outward', () => {
      const p21 = SHEET_PRESETS.find(p => p.id === '3x7')!.layout
      const f = correctSpread(p21, 0, 1.5)
      expect(yOf(f, 3)).toBeCloseTo(yOf(p21, 3), 5)
      expect(yOf(f, 0)).toBeCloseTo(yOf(p21, 0) + 1.5, 5)
      expect(yOf(f, 6)).toBeCloseTo(yOf(p21, 6) - 1.5, 5)
      expect(f.left).toBe(p21.left)
    })

    it('does nothing for 0, a single column, or no number', () => {
      expect(correctSpread(p65, 0, 0)).toEqual(p65)
      expect(correctSpread({ ...p65, cols: 1 }, 2, 0)).toEqual({ ...p65, cols: 1 })
      expect(correctSpread(p65, NaN, 0)).toEqual(p65)
    })

    it('a fix too big shows up in layoutError', () => {
      expect(layoutError(correctSpread(p65, -20, 0))).not.toBeNull()
    })
  })

  it('sizes the label text: smaller on small labels, never below the floor', () => {
    const big = labelMetrics(70, 37, true)
    const small = labelMetrics(38.1, 21.2, true)
    expect(big.namePt).toBe(9)
    expect(big.codePt).toBeGreaterThan(0)
    expect(big.descLines).toBeGreaterThanOrEqual(3)
    expect(small.namePt).toBe(6)
    expect(small.pricePt).toBe(7)
    expect(small.codePt).toBe(0)
    expect(small.descLines).toBeGreaterThanOrEqual(1)
    const noCode = labelMetrics(38.1, 21.2, false)
    expect(noCode.barH).toBe(0)
    expect(noCode.descLines).toBeGreaterThan(small.descLines)
    expect(labelMetrics(20, 10, true).descLines).toBe(0)
  })

  it('counts the labels on a sheet', () => {
    expect(perSheet(L)).toBe(24)
    expect(perSheet({ ...L, cols: 2, rows: 7 })).toBe(14)
  })

  it('says when the labels do not fit', () => {
    expect(layoutError({ ...L, cols: 4 })).toMatch(/ширина/)
    expect(layoutError({ ...L, rows: 9 })).toMatch(/височина/)
    expect(layoutError({ ...L, cols: 1.5 })).toMatch(/цели числа/)
    expect(layoutError({ ...L, width: -1 })).toMatch(/0 или повече/)
    expect(layoutError({ ...L, width: 10 })).toMatch(/по-малък/)
    expect(layoutError({ ...L, offsetY: -2.5 })).toBeNull()
    expect(layoutError({ ...L, offsetX: 21 })).toMatch(/Отместването/)
  })

  it('fills pages and pads the last one', () => {
    const pages = paginate(Array.from({ length: 30 }, (_, i) => i), L)
    expect(pages).toHaveLength(2)
    expect(pages[0]).toHaveLength(24)
    expect(pages[1].filter(x => x !== null)).toEqual([24, 25, 26, 27, 28, 29])
    expect(pages[1]).toHaveLength(24)
  })

  it('starts after the cells already used', () => {
    const pages = paginate([1, 2, 3], L, 23)
    expect(pages).toHaveLength(2)
    expect(pages[0].slice(0, 22).every(x => x === null)).toBe(true)
    expect(pages[0].slice(22)).toEqual([1, 2])
    expect(pages[1][0]).toBe(3)
    expect(paginate([1], L, 999)[0][23]).toBe(1)
    expect(paginate([1], L, 0)[0][0]).toBe(1)
  })

  it('no labels, no pages', () => {
    expect(paginate([], L)).toEqual([])
  })

  it('turns product HTML into plain text', () => {
    expect(plainText('<p>Крем за лице<br/>50&nbsp;мл</p><ul><li>SPF&amp;UV</li></ul>')).toBe('Крем за лице 50 мл SPF&UV')
    expect(plainText(null)).toBe('')
  })
})
