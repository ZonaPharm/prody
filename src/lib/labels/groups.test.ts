import { describe, expect, it } from 'vitest'
import { groupBySheet, loadInstruction } from './groups'

type It = { id: string; sheet: string | null }
const of = (x: It) => x.sheet

describe('groupBySheet', () => {
  it('keeps one group when no product has a sheet (as before)', () => {
    const g = groupBySheet<It>([{ id: 'a', sheet: null }, { id: 'b', sheet: null }], of, '3x8')
    expect(g).toEqual([{ sheet: null, items: [{ id: 'a', sheet: null }, { id: 'b', sheet: null }] }])
  })

  it('splits by sheet in the order they first appear', () => {
    const g = groupBySheet<It>([{ id: 'a', sheet: '5x13' }, { id: 'b', sheet: '3x7' }, { id: 'c', sheet: '5x13' }], of, '3x8')
    expect(g.map(x => [x.sheet, x.items.map(i => i.id).join('')])).toEqual([['5x13', 'ac'], ['3x7', 'b']])
  })

  it('puts the ones without a sheet with the chosen sheet, or on their own', () => {
    const items: It[] = [{ id: 'a', sheet: '5x13' }, { id: 'b', sheet: null }, { id: 'c', sheet: '3x7' }]
    expect(groupBySheet(items, of, '3x7').map(x => [x.sheet, x.items.map(i => i.id).join('')])).toEqual([['5x13', 'a'], ['3x7', 'bc']])
    expect(groupBySheet(items, of, '3x8').map(x => [x.sheet, x.items.map(i => i.id).join('')])).toEqual([['5x13', 'a'], [null, 'b'], ['3x7', 'c']])
  })
})

describe('loadInstruction', () => {
  it('says which paper goes on top', () => {
    expect(loadInstruction([{ name: '65 на лист', sheets: 1 }, { name: '21 на лист', sheets: 2 }]))
      .toBe('Сложи в принтера: отгоре 1 лист „65 на лист“, под него 2 листа „21 на лист“.')
  })
  it('says nothing for one kind of paper', () => {
    expect(loadInstruction([{ name: '65 на лист', sheets: 3 }])).toBe('')
    expect(loadInstruction([{ name: '65 на лист', sheets: 3 }, { name: '21 на лист', sheets: 0 }])).toBe('')
  })
})
