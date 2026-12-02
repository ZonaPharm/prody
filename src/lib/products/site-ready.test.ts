import { describe, expect, it } from 'vitest'
import { listBg, siteMissing } from './site-ready'

describe('siteMissing', () => {
  it('needs a shop title', () => {
    expect(siteMissing({ wp_title: null })).toEqual(['заглавие за сайта'])
    expect(siteMissing({})).toEqual(['заглавие за сайта'])
    expect(siteMissing({ wp_title: '   ' })).toEqual(['заглавие за сайта'])
  })
  it('is ready with a title', () => {
    expect(siteMissing({ wp_title: 'Пластири за сън' })).toEqual([])
  })
})

describe('listBg', () => {
  it('joins with commas and „и“', () => {
    expect(listBg([])).toBe('')
    expect(listBg(['а'])).toBe('а')
    expect(listBg(['а', 'б'])).toBe('а и б')
    expect(listBg(['а', 'б', 'в'])).toBe('а, б и в')
  })
})
