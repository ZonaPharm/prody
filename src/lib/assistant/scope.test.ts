import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({ logAction: vi.fn(async () => {}) }))

import { guidesFor, isFull, screensFor, whoFrom } from './scope'
import { readableFor, toolsFor } from './registry'
import { promptFor } from './prompt'
import { GUIDES } from './guides'
import type { Role } from '@/lib/roles'

const as = (...roles: Role[]) => ({ userId: 'u', name: 'Ани', roles, storeId: 's1' })
const names = (roles: Role[], actions = false) => toolsFor({ roles }, { actions }).map(t => t.name)

// Tools that show the chain's figures, other people or purchase prices: admins only.
const ADMIN_ONLY = ['sales_summary', 'list_sales', 'stock_history', 'activity_log', 'people_and_stores', 'find_products', 'propose_delivery_draft', 'propose_product_change', 'read_link']

describe('isFull and whoFrom', () => {
  it('only an admin (the CEO is one too) gets the whole assistant', () => {
    expect(isFull({ roles: ['admin'] })).toBe(true)
    expect(isFull({ roles: ['admin', 'ceo'] })).toBe(true)
    expect(isFull({ roles: ['office', 'seller', 'driver'] })).toBe(false)
  })
  it('the person and store come from the users row', () => {
    expect(whoFrom({ id: 'x', display_name: 'Ани', store_id: 's9', roles: ['seller'] })).toEqual({ userId: 'x', name: 'Ани', roles: ['seller'], storeId: 's9' })
  })
})

describe('guides and screens per role', () => {
  it("a seller gets the sellers' guide only, never the admins'", () => {
    expect(guidesFor({ roles: ['seller'] })).toEqual(['seller'])
    expect(guidesFor({ roles: ['office', 'driver'] })).toEqual(['office', 'driver'])
    expect(guidesFor({ roles: ['admin', 'ceo'] })).toEqual(['admin', 'ceo'])
  })
  it('screens are those of the role', () => {
    const s = screensFor({ roles: ['seller'] }).map(([h]) => h)
    expect(s).toContain('/my-sales')
    expect(s).not.toContain('/reports')
    expect(s).not.toContain('/settings')
  })
})

describe('toolsFor', () => {
  it('nobody but an admin has a tool for the chain or other people', () => {
    for (const roles of [['seller'], ['office'], ['driver'], ['accountant'], ['office', 'driver', 'seller']] as Role[][]) {
      const got = names(roles, true)
      for (const t of ADMIN_ONLY) expect(got, `${roles.join('+')} has ${t}`).not.toContain(t)
    }
    expect(names(['admin'])).toEqual(expect.arrayContaining(ADMIN_ONLY))
  })
  it('a seller asks about their own work', () => {
    expect(names(['seller'])).toEqual(expect.arrayContaining(['my_sales', 'my_store_arrivals', 'my_requests', 'my_leave', 'my_tasks', 'product_info', 'out_of_scope']))
  })
  it('cards only with the switch on, and the request card only for sellers', () => {
    expect(names(['seller'])).not.toContain('propose_leave')
    expect(names(['seller'], true)).toEqual(expect.arrayContaining(['propose_stock_request', 'propose_leave', 'propose_task_done', 'make_file']))
    expect(names(['driver'], true)).not.toContain('propose_stock_request')
    expect(names(['driver'], true)).toContain('propose_leave')
  })
  it('a file can only be made from the person\'s own look-ups', () => {
    const r = readableFor(toolsFor({ roles: ['seller'] }, { actions: true })).map(t => t.name)
    expect(r).toContain('my_sales')
    expect(r.some(n => n.startsWith('propose_') || n === 'make_file' || n === 'out_of_scope')).toBe(false)
    expect(r).not.toContain('sales_summary')
  })
})

describe('promptFor', () => {
  it("a seller's instructions hold the sellers' guide and not the admins'", () => {
    const p = promptFor('2026-12-06', as('seller'))
    expect(p).toContain(GUIDES.seller.slice(0, 200))
    expect(p).not.toContain(GUIDES.admin.slice(0, 200))
    expect(p).toContain('Only their own information')
    expect(p).toContain('You change nothing')
  })
  it('with the switch on it says what it may prepare', () => {
    const p = promptFor('2026-12-06', as('seller'), { actions: true })
    expect(p).toContain('propose_stock_request')
    expect(p).not.toContain('You change nothing and save nothing')
  })
  it('an admin keeps the admin instructions and guide', () => {
    const p = promptFor('2026-12-06', as('admin'))
    expect(p).toContain('an administrator')
    expect(p).toContain(GUIDES.admin.slice(0, 200))
  })
})
