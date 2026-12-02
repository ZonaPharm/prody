import { describe, expect, it } from 'vitest'
import { countText, priceStickerFit, toCells, wrapLines } from './cells'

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

describe('wrapLines', () => {
  it('wraps at spaces', () => {
    expect(wrapLines('', 10)).toBe(0)
    expect(wrapLines('Чай', 10)).toBe(1)
    expect(wrapLines('Билков чай Лайка', 10)).toBe(2)
    expect(wrapLines('Билков чай Лайка', 16)).toBe(1)
  })
  it('breaks a word longer than a line', () => {
    expect(wrapLines('Антихистаминово', 5)).toBe(3)
  })
})

describe('priceStickerFit', () => {
  const MM = 25.4 / 72
  const fits = (name: string, price: string, w: number, h: number) => {
    const f = priceStickerFit(name, price, w, h)
    const inner = w - 2 * f.pad
    const lines = wrapLines(name, inner / (f.namePt * MM * 0.55))
    const used = 2 * f.pad + lines * f.namePt * MM * 1.12 + f.gap + f.pricePt * MM
    return { f, used }
  }

  it('fits the whole name and the price on half a 65-a-sheet cell (19 × 21.2 mm)', () => {
    for (const name of ['Чай', 'Шампоан против пърхот Head & Shoulders 400 мл', 'Витамин C 1000 мг с шипка и цинк, 30 ефервесцентни таблетки за разтваряне']) {
      const { f, used } = fits(name, '125,50 €', 19, 21.2)
      expect(used).toBeLessThanOrEqual(21.2)
      expect(f.namePt).toBeGreaterThanOrEqual(4)
      expect(f.pricePt).toBeGreaterThanOrEqual(9)
    }
  })

  it('keeps a short name at 7 pt and makes a long one smaller', () => {
    expect(priceStickerFit('Чай', '3,20 €', 19, 21.2).namePt).toBe(7)
    expect(priceStickerFit('Витамин C 1000 мг с шипка и цинк, 30 ефервесцентни таблетки за разтваряне', '3,20 €', 19, 21.2).namePt).toBeLessThan(7)
  })

  it('keeps the price on one line inside the sticker', () => {
    for (const price of ['1,50 €', '12,50 €', '125,50 €', '1 250,00 €']) {
      const f = priceStickerFit('Крем', price, 19, 21.2)
      expect(price.length * 0.56 * f.pricePt * MM).toBeLessThan(19 - 2 * f.pad)
    }
  })
})
