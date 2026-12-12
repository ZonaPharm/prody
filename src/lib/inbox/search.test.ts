import { describe, it, expect } from 'vitest'
import { searchWords, tsQuery } from './queries'

describe('inbox search words', () => {
  it('keeps letters and digits, lower case, drops symbols that would break the query', () => {
    expect(searchWords('Чай „Липа“ & 4711:*')).toEqual(['чай', 'липа', '4711'])
    expect(tsQuery(searchWords('Фармнет 203139612'))).toBe('фармнет:* & 203139612:*')
  })
  it('drops one-letter words but keeps one digit', () => {
    expect(searchWords('и 5 ml')).toEqual(['5', 'ml'])
    expect(searchWords('  ')).toEqual([])
  })
})
