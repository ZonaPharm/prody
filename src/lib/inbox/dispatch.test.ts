import { describe, it, expect } from 'vitest'
import { dispatchPlan, dispatchSummary } from './dispatch'

const TK = 'tk', OFFICE = 'office'

describe('dispatchPlan', () => {
  it('his example: 1000 Колаген Експрес, Телекомплект has 900 → 100 from Офис', () => {
    const plan = dispatchPlan([{ product_id: 'k', name: 'Колаген Експрес', quantity: 1000 }], { k: { [TK]: 900, [OFFICE]: 250 } }, TK, OFFICE, true)
    expect(plan[0]).toMatchObject({ quantity: 1000, have: 900, topup: 100, missing: 0 })
    const s = dispatchSummary({ client: 'Клиент ООД', storeName: 'Телекомплект', officeName: 'Офис', plan })
    expect(s[0]).toBe('Изписване към Клиент ООД: от Телекомплект излизат 1000 бр. от 1 продукт: 1000 × Колаген Експрес.')
    expect(s[1]).toBe('В Телекомплект няма достатъчно: първо от Офис се прехвърлят 100 бр. Колаген Експрес. Занесете ги физически.')
    expect(s.at(-1)).toContain('не продажба')
  })
  it('Офис short too → missing', () => {
    const plan = dispatchPlan([{ product_id: 'k', name: 'К', quantity: 1000 }], { k: { [TK]: 900, [OFFICE]: 40 } }, TK, OFFICE, true)
    expect(plan[0]).toMatchObject({ topup: 40, missing: 60 })
    expect(dispatchSummary({ client: 'X', storeName: 'Телекомплект', officeName: 'Офис', plan }).join(' ')).toContain('К (липсват 60 бр.)')
  })
  it('no top-up from the office into itself; same product twice adds up', () => {
    const plan = dispatchPlan([{ product_id: 'a', name: 'А', quantity: 3 }, { product_id: 'a', name: 'А', quantity: 4 }], { a: { [OFFICE]: 5 } }, OFFICE, OFFICE, true)
    expect(plan).toHaveLength(1)
    expect(plan[0]).toMatchObject({ quantity: 7, have: 5, topup: 0, missing: 2 })
  })
  it('top-up switched off', () => {
    expect(dispatchPlan([{ product_id: 'a', name: 'А', quantity: 3 }], { a: { [TK]: 1, [OFFICE]: 9 } }, TK, OFFICE, false)[0]).toMatchObject({ topup: 0, missing: 2 })
  })
})
