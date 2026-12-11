import { describe, expect, it } from 'vitest'
import { mayActOn, storesFor } from './access'

const OFFICE = 'office-id'
describe('mayActOn', () => {
  it('lets an admin act anywhere', () => {
    expect(mayActOn({ role: 'admin', roles: ['admin'] }, 'S1', OFFICE)).toBe(true)
  })
  it('lets Офис act only in Офис', () => {
    const p = { role: 'seller', roles: ['office'] }
    expect(mayActOn(p, OFFICE, OFFICE)).toBe(true)
    expect(mayActOn(p, 'S1', OFFICE)).toBe(false)
  })
  it('lets a seller act only in their own store', () => {
    const p = { role: 'seller', roles: ['seller'], store_id: 'S1' }
    expect(mayActOn(p, 'S1', OFFICE)).toBe(true)
    expect(mayActOn(p, 'S2', OFFICE)).toBe(false)
    expect(mayActOn(p, OFFICE, OFFICE)).toBe(false)
  })
  it('refuses inactive people and no store', () => {
    expect(mayActOn({ role: 'admin', is_active: false }, 'S1', OFFICE)).toBe(false)
    expect(mayActOn({ role: 'admin' }, '', OFFICE)).toBe(false)
    expect(mayActOn(null, 'S1', OFFICE)).toBe(false)
  })
  it('lists the stores a person may open', () => {
    const stores = [{ id: OFFICE }, { id: 'S1' }, { id: 'S2' }]
    expect(storesFor({ roles: ['office', 'seller'], store_id: 'S2' }, stores, OFFICE).map(s => s.id)).toEqual([OFFICE, 'S2'])
  })
})
