import { describe, expect, it } from 'vitest'
import { countText, pricePt, toCells } from './cells'

const full = (label: string) => ({ label, priceOnly: false })
const price = (label: string) => ({ label, priceOnly: true })

describe('toCells', () => {
  it('gives a full label a whole cell', () => {
    expect(toCells([full('A'), full('B')])).toEqual([
      { kind: 'full', label: 'A' },
      { kind: 'full', label: 'B' },
    ])
  })

  it('puts two price stickers in a cell, also of different products', () => {
    expect(toCells([price('A'), price('A'), price('A'), price('B')])).toEqual([
      { kind: 'price', labels: ['A', 'A'] },
      { kind: 'price', labels: ['A', 'B'] },
    ])
  })

  it('leaves the last half empty on an odd count', () => {
    expect(toCells([price('A'), price('A'), price('A')])).toEqual([
      { kind: 'price', labels: ['A', 'A'] },
      { kind: 'price', labels: ['A', null] },
    ])
  })

  it('keeps the order: a full label between price stickers starts a new cell', () => {
    expect(toCells([price('A'), full('F'), price('B'), price('B')])).toEqual([
      { kind: 'price', labels: ['A', null] },
      { kind: 'full', label: 'F' },
      { kind: 'price', labels: ['B', 'B'] },
    ])
  })

  it('130 price stickers fill the 65 cells of one sheet', () => {
    const cells = toCells(Array.from({ length: 130 }, () => price('A')))
    expect(cells).toHaveLength(65)
    expect(cells.every(c => c.kind === 'price' && c.labels.every(Boolean))).toBe(true)
  })

  it('is empty for no labels', () => {
    expect(toCells([])).toEqual([])
  })
})

describe('countText', () => {
  it('names labels and price stickers, leaving out the empty part', () => {
    expect(countText(3, 0)).toBe('3 етикета')
    expect(countText(1, 0)).toBe('1 етикет')
    expect(countText(0, 10)).toBe('10 стикера с цена')
    expect(countText(0, 1)).toBe('1 стикер с цена')
    expect(countText(2, 5)).toBe('2 етикета и 5 стикера с цена')
    expect(countText(0, 0)).toBe('0 етикета')
  })
})

describe('pricePt', () => {
  const MM = 25.4 / 72
  it('fits the price on half a 65-a-sheet cell (19 × 21.2 mm) with a margin', () => {
    for (const text of ['1,50 €', '12,50 €', '125,50 €', '1 250,00 €']) {
      const pt = pricePt(text, 19, 21.2)
      expect(pt).toBeGreaterThanOrEqual(7)
      // 0.56 em is the real width of an Arial bold digit; it must fit inside 19 mm.
      expect(text.length * 0.56 * pt * MM).toBeLessThan(19 - 1.5)
    }
  })

  it('is readable on the 65 sheet for an ordinary price', () => {
    expect(pricePt('12,50 €', 19, 21.2)).toBeGreaterThanOrEqual(11)
  })

  it('is capped on a big sticker', () => {
    expect(pricePt('9,90 €', 35, 37)).toBe(22)
  })
})
