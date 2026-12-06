import { describe, expect, it } from 'vitest'
import { deleteBlockedReason } from './delete-check'

describe('deleteBlockedReason', () => {
  it('lets a product without history go', () => {
    expect(deleteBlockedReason({})).toBeNull()
    expect(deleteBlockedReason({ sales: 0, delivery_items: 0 })).toBeNull()
  })
  it('names what keeps the product', () => {
    expect(deleteBlockedReason({ sales: 3 })).toBe(
      'Продуктът не може да се изтрие, защото има продажби. Ако вече не се продава, сменете статуса му на „Неактивен“ от „Редактирай“.',
    )
    expect(deleteBlockedReason({ sales: 1, delivery_items: 2, stock_corrections: 1 })).toContain(
      'има продажби, доставки и корекции на наличност.',
    )
  })
})
