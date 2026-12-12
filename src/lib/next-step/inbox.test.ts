import { describe, expect, it } from 'vitest'
import { afterInboxDelivery, afterInboxDispatch, afterInboxPaid } from './build'

describe('„Какво следва“ for incoming documents', () => {
  it('delivery draft: made order named, stock not changed yet, button to the draft', () => {
    const i = afterInboxDelivery({ deliveryId: 'd1', supplier: 'Панацея', orderNumber: 7, madeOrder: true, lines: 2, units: 30 })
    expect(i.done).toBe('Prody направи поръчка ПР-000007 към Панацея по документа; 2 реда, 30 бр.; наличностите още не са променени.')
    expect(i.next[0]).toMatchObject({ who: 'Вие', you: true })
    expect(i.action?.href).toBe('/deliveries/d1')
  })
  it('dispatch with top-up: Офис carries the shortfall, the store hands over', () => {
    const i = afterInboxDispatch({ number: 3, client: 'Аптека Х', store: 'Телекомплект', office: 'Офис', fromOffice: false, units: 1000, topup: 100 })
    expect(i.next.map(n => n.who)).toEqual(['Офис', 'Телекомплект'])
    expect(i.expected).toBe('Кажете на Офис да занесе 100 бр. до Телекомплект.')
    expect(i.done).toContain('И-000003')
  })
  it('dispatch straight from Офис: nothing to carry', () => {
    const i = afterInboxDispatch({ number: 4, client: 'К', store: 'Офис', office: 'Офис', fromOffice: true, units: 5, topup: 0 })
    expect(i.next).toHaveLength(1)
    expect(i.expected).toBeNull()
  })
  it('paid', () => {
    expect(afterInboxPaid({ paid: true, docNumber: '42' }).title).toBe('Отбелязано като платено')
  })
})
