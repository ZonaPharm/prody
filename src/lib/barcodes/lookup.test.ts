import { describe, it, expect } from 'vitest'
import { exactCodeFilter } from './lookup'

describe('exactCodeFilter', () => {
  it('looks for the code in both columns', () => {
    expect(exactCodeFilter(' 2000000000015 ')).toBe('barcode.in.(2000000000015),internal_barcode.in.(2000000000015)')
  })
  it('takes a UPC both ways', () => {
    expect(exactCodeFilter('012345678905')).toBe('barcode.in.(012345678905,0012345678905),internal_barcode.in.(012345678905,0012345678905)')
  })
  it('refuses text that cannot be a code', () => {
    expect(exactCodeFilter('')).toBeNull()
    expect(exactCodeFilter('a,b)')).toBeNull()
    expect(exactCodeFilter('крем')).toBeNull()
    expect(exactCodeFilter('x'.repeat(49))).toBeNull()
  })
})
