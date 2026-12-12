import { describe, expect, it } from 'vitest'
import { changeDue, euroBg, parseGiven, shortBy, suggestedNotes } from './change'

describe('suggestedNotes', () => {
  it('offers the next round sums and notes above the total', () => {
    expect(suggestedNotes(3.2)).toEqual([5, 10, 20])
    expect(suggestedNotes(12.3)).toEqual([15, 20, 50])
    expect(suggestedNotes(15.5)).toEqual([20, 50, 100])
    expect(suggestedNotes(47)).toEqual([50, 100, 200])
    expect(suggestedNotes(0.3)).toEqual([5, 10, 20])
  })

  it('does not offer the exact total: that is „В брой“', () => {
    expect(suggestedNotes(20)).toEqual([25, 30, 50])
    expect(suggestedNotes(5)).toEqual([10, 20, 50])
  })

  it('goes above the biggest note for big totals', () => {
    expect(suggestedNotes(201.4)).toEqual([205, 210])
    expect(suggestedNotes(560)).toEqual([565, 570])
  })

  it('offers nothing for an empty or free cart', () => {
    expect(suggestedNotes(0)).toEqual([])
    expect(suggestedNotes(NaN)).toEqual([])
  })
})

describe('changeDue', () => {
  it('counts in cents', () => {
    expect(changeDue(15.55, 20)).toBe(4.45)
    expect(changeDue(0.1 + 0.2, 1)).toBe(0.7)
    expect(changeDue(12.3, 12.3)).toBe(0)
  })

  it('is null when the money does not cover the total', () => {
    expect(changeDue(15.55, 15.5)).toBeNull()
    expect(shortBy(15.55, 15.5)).toBe(0.05)
    expect(shortBy(15.55, 20)).toBe(0)
  })
})

describe('parseGiven', () => {
  it('reads what a seller types', () => {
    expect(parseGiven('20')).toBe(20)
    expect(parseGiven('20,50')).toBe(20.5)
    expect(parseGiven(' 20.5 ')).toBe(20.5)
    expect(parseGiven('20 €')).toBe(20)
  })

  it('refuses anything that is not a sum', () => {
    expect(parseGiven('')).toBeNull()
    expect(parseGiven('0')).toBeNull()
    expect(parseGiven('abc')).toBeNull()
    expect(parseGiven('1,234')).toBeNull()
    expect(parseGiven('-5')).toBeNull()
  })
})

it('writes euro with a comma', () => {
  expect(euroBg(4.45)).toBe('4,45 €')
  expect(euroBg(0)).toBe('0,00 €')
})
