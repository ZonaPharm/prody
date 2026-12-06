import { describe, expect, it } from 'vitest'
import { mayUseAssistant } from './access'

describe('mayUseAssistant', () => {
  it('an active admin with the tick may', () => {
    expect(mayUseAssistant({ role: 'admin', roles: ['admin'] }, true)).toBe(true)
  })
  it('without the tick nobody may', () => {
    expect(mayUseAssistant({ role: 'admin', roles: ['admin'] }, false)).toBe(false)
  })
  it('Офис, a seller, a driver or an accountant may, with the tick and the staff switch on', () => {
    expect(mayUseAssistant({ role: 'seller', roles: ['office', 'driver'] }, true, true)).toBe(true)
    expect(mayUseAssistant({ role: 'seller', roles: ['seller'] }, true, true)).toBe(true)
    expect(mayUseAssistant({ role: 'seller', roles: ['accountant'] }, true, true)).toBe(true)
    expect(mayUseAssistant({ role: 'seller', roles: ['seller'] }, false, true)).toBe(false)
  })
  it('with the staff switch off only admins may (Владимир: on and off)', () => {
    expect(mayUseAssistant({ role: 'seller', roles: ['seller'] }, true, false)).toBe(false)
    expect(mayUseAssistant({ role: 'seller', roles: ['office'] }, true)).toBe(false)
    expect(mayUseAssistant({ role: 'admin', roles: ['admin'] }, true, false)).toBe(true)
  })
  it('a person with no role at all may not', () => {
    expect(mayUseAssistant({ roles: [] }, true, true)).toBe(false)
  })
  it('a deactivated admin may not', () => {
    expect(mayUseAssistant({ role: 'admin', roles: ['admin'], is_active: false }, true)).toBe(false)
  })
  it('before the roles migration the old role still decides', () => {
    expect(mayUseAssistant({ role: 'admin' }, true)).toBe(true)
  })
})
