import { describe, expect, it } from 'vitest'
import { clampReserve, planShopStock, summaryText, targetStatus, type LinkedProduct, type ShopItem } from './plan'

const shop = (id: number, over: Partial<ShopItem> = {}): ShopItem => ({
  id, name: `Сайт ${id}`, status: 'publish', type: 'simple', manage_stock: false, stock_status: 'instock', ...over,
})
const prod = (id: string, wp: number, free: number): LinkedProduct => ({ id, name: `Продукт ${id}`, wp_product_id: wp, free })

describe('targetStatus', () => {
  it('is „Наличен“ only above the reserve', () => {
    expect(targetStatus(2, 1)).toBe('instock')
    expect(targetStatus(1, 1)).toBe('outofstock')
    expect(targetStatus(0, 0)).toBe('outofstock')
    expect(targetStatus(1, 0)).toBe('instock')
  })
})

describe('clampReserve', () => {
  it('keeps it a whole number from 0 to 50, default 1', () => {
    expect(clampReserve(3)).toBe(3)
    expect(clampReserve(-2)).toBe(0)
    expect(clampReserve(900)).toBe(50)
    expect(clampReserve(2.7)).toBe(2)
    expect(clampReserve('x')).toBe(1)
  })
})

describe('planShopStock', () => {
  it('marks a product with nothing free in the Office as Изчерпан', () => {
    const plan = planShopStock([prod('a', 10, 0)], [shop(10)], 1)
    expect(plan.changes).toEqual([{ id: 10, stock_status: 'outofstock' }])
    expect(plan.rows[0]).toMatchObject({ action: 'change', current: 'instock', target: 'outofstock' })
    expect(plan.counts).toMatchObject({ to_outofstock: 1, to_instock: 0 })
  })

  it('brings a product back when the Office has stock again', () => {
    const plan = planShopStock([prod('a', 10, 5)], [shop(10, { stock_status: 'outofstock' })], 1)
    expect(plan.changes).toEqual([{ id: 10, stock_status: 'instock' }])
  })

  it('sends nothing for a product already right', () => {
    const plan = planShopStock([prod('a', 10, 5), prod('b', 11, 0)], [shop(10), shop(11, { stock_status: 'outofstock' })], 1)
    expect(plan.changes).toEqual([])
    expect(plan.counts.same).toBe(2)
  })

  it('treats „по поръчка“ on the shop as something to correct', () => {
    const plan = planShopStock([prod('a', 10, 0)], [shop(10, { stock_status: 'onbackorder' })], 0)
    expect(plan.changes).toEqual([{ id: 10, stock_status: 'outofstock' }])
  })

  it('never touches a product that is gone, trashed, counted by the shop or variable', () => {
    const plan = planShopStock(
      [prod('gone', 1, 0), prod('trash', 2, 0), prod('count', 3, 0), prod('var', 4, 0)],
      [shop(2, { status: 'trash' }), shop(3, { manage_stock: true }), shop(4, { type: 'variable' })],
      1,
    )
    expect(plan.changes).toEqual([])
    expect(Object.fromEntries(plan.rows.map(r => [r.product_id, r.skip_reason]))).toEqual({
      gone: 'missing', trash: 'trash', count: 'counts_units', var: 'not_simple',
    })
    expect(plan.counts.skipped).toBe(4)
  })

  it('lists shop products Prody does not know, without the trash, and never changes them', () => {
    const plan = planShopStock([prod('a', 10, 5)], [shop(10), shop(20, { name: 'Б' }), shop(21, { name: 'А' }), shop(22, { status: 'trash' })], 1)
    expect(plan.unlinked.map(u => u.id)).toEqual([21, 20])
    expect(plan.changes.every(c => c.id === 10)).toBe(true)
  })

  it('puts the changes first', () => {
    const plan = planShopStock([prod('a', 10, 5), prod('b', 11, 0)], [shop(10), shop(11)], 1)
    expect(plan.rows.map(r => r.action)).toEqual(['change', 'same'])
  })

  it('uses the clamped reserve', () => {
    const plan = planShopStock([prod('a', 10, 3)], [shop(10)], 99)
    expect(plan.reserve).toBe(50)
    expect(plan.changes).toEqual([{ id: 10, stock_status: 'outofstock' }])
  })
})

describe('summaryText', () => {
  it('says what happened in one line', () => {
    expect(summaryText({ to_instock: 0, to_outofstock: 0, failed: 0 })).toBe('Без промени')
    expect(summaryText({ to_instock: 2, to_outofstock: 3, failed: 1 })).toBe('3 → Изчерпан, 2 → Наличен, 1 не минаха')
  })
})
