import { describe, expect, it } from 'vitest'
import { siteRows } from './sites-db'

describe('siteRows', () => {
  const sites = [
    { id: 'b', name: 'Бета', domain: 'b.bg' },
    { id: 'shop', name: 'ЗонаФарм', domain: 'zonapharm.com' },
    { id: 'n', name: 'Нов', domain: 'n.bg' },
    { id: 'a', name: 'Алфа', domain: 'a.bg' },
  ]
  const choices = [
    { website_id: 'a', name: 'Алфа', domain: 'a.bg', included: true, decided_at: '2026-12-01' },
    { website_id: 'b', name: 'Бета', domain: 'b.bg', included: false, decided_at: '2026-12-01' },
    { website_id: 'n', name: 'Нов', domain: 'n.bg', included: false, decided_at: null },
  ]
  it('the shop first and always counted, then new ones (off), then by name', () => {
    expect(siteRows(sites, choices, 'shop').map(r => [r.id, r.included, r.isNew, r.isShop])).toEqual([
      ['shop', true, false, true],
      ['n', false, true, false],
      ['a', true, false, false],
      ['b', false, false, false],
    ])
  })
  it('without choices every other site is new and off', () => {
    expect(siteRows(sites, [], 'shop').filter(r => !r.isShop).every(r => r.isNew && !r.included)).toBe(true)
  })
})
