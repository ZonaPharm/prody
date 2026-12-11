import { describe, expect, it } from 'vitest'
import { allowedArea, tasksFor, viewerOf } from './who'

const env = process.env as Record<string, string | undefined>
env.DELIVERIES_ENABLED = 'all'

const admin = { id: 'a', email: 'a@x', role: 'admin', roles: ['admin', 'office', 'driver'], store_id: null }
const office = { id: 'o', email: 'o@x', role: 'seller', roles: ['office'], store_id: 'w' }
const seller = { id: 's', email: 's@x', role: 'seller', roles: ['seller'], store_id: 'st' }
const ceo = { id: 'c', email: 'c@x', role: 'admin', roles: ['ceo', 'admin', 'office'], store_id: null }

describe('allowedArea', () => {
  it('the admin area only for who the admin layout lets in', () => {
    expect(allowedArea(admin, 'admin', false)).toBe('admin')
    expect(allowedArea(admin, 'admin', true)).toBe('seller')
    expect(allowedArea(office, 'admin', false)).toBe('admin')
    expect(allowedArea(seller, 'admin', false)).toBe('seller')
    expect(allowedArea(admin, 'seller', false)).toBe('seller')
  })
})

describe('tasksFor', () => {
  it('same as the two Задачи pages', () => {
    expect(tasksFor(admin, 'admin')).toEqual({ role: 'admin', userId: 'a', storeId: null, officeOnly: false, isDriver: true, isCeo: false })
    expect(tasksFor(office, 'admin')).toMatchObject({ role: 'admin', officeOnly: true, storeId: null })
    expect(tasksFor(seller, 'seller')).toEqual({ role: 'seller', userId: 's', storeId: 'st', isDriver: false })
    expect(tasksFor(ceo, 'admin').isCeo).toBe(true)
  })
})

describe('viewerOf', () => {
  it('reads the roles', () => {
    expect(viewerOf(ceo)).toEqual({ id: 'c', admin: true, office: true, ceo: true })
    expect(viewerOf(seller)).toEqual({ id: 's', admin: false, office: false, ceo: false })
  })
})
