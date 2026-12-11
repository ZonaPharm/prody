import { describe, expect, it } from 'vitest'
import { markPieces } from '@/components/inbox/document-viewer'

describe('marking where a value came from', () => {
  it('marks every place, case and spacing aside, longest term first', () => {
    const p = markPieces('Ред 1: ВИТАМИН C  500 mg\nкод CH-L20, витамин c 500 mg', ['Витамин C 500 mg', 'CH-L20', 'x'])
    expect(p.filter(x => x.mark).map(x => x.text)).toEqual(['ВИТАМИН C  500 mg', 'CH-L20', 'витамин c 500 mg'])
    expect(p.map(x => x.text).join('')).toBe('Ред 1: ВИТАМИН C  500 mg\nкод CH-L20, витамин c 500 mg')
  })
  it('special characters are taken literally; nothing to mark gives the text as is', () => {
    expect(markPieces('Цена (с ДДС) 1.20', ['(с ДДС)']).filter(x => x.mark).map(x => x.text)).toEqual(['(с ДДС)'])
    expect(markPieces('abc', [])).toEqual([{ text: 'abc', mark: false }])
  })
})
