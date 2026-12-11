import { describe, expect, it } from 'vitest'
import { afterPickupApproved, afterPickupStep, afterSuggestedOrder, type PickupSnap } from './ceo-suggestions'
import { isEmpty } from './types'

const today = '2026-12-11'
const base: PickupSnap = { id: 'p1', number: 7, from: 'Варна', to: 'Ботев', units: 14, driver: null, date: null }

describe('afterSuggestedOrder', () => {
  it('says the draft is not sent and links to it', () => {
    const i = afterSuggestedOrder({ supplier: 'Панацея', orderId: 'o1', number: 12, units: 30 })
    expect(i.title).toContain('ПР-000012')
    expect(i.done).toContain('Още нищо не е изпратено')
    expect(i.action?.href).toBe('/deliveries/orders/o1')
    expect(i.next.some(l => l.what.includes('Поръчах я сам'))).toBe(true)
  })
})

describe('afterPickupApproved', () => {
  it('without a driver Офис chooses one first', () => {
    const i = afterPickupApproved(base, today)
    expect(i.next[0].who).toBe('Продавачите във Варна')
    expect(i.next[1]).toMatchObject({ who: 'Офис', what: expect.stringContaining('шофьор') })
    expect(i.next.at(-1)?.who).toBe('Продавачите в Ботев')
    expect(i.expected).toBeNull()
    expect(i.related).toContain('pickup-aside-p1')
  })

  it('with a driver names who and when', () => {
    const i = afterPickupApproved({ ...base, driver: 'Ивайло', date: '2026-12-12' }, today)
    expect(i.next[1].who).toContain('Ивайло')
    expect(i.next[1].what).toContain('Взех ги')
    expect(i.next.filter(l => l.who === 'Шофьорът')).toHaveLength(0)
  })
})

describe('afterPickupStep', () => {
  it('set aside tells the store to keep them', () => {
    const i = afterPickupStep('set_aside', base, today)
    expect(i.done).toContain('Не ги продавайте')
    expect(i.expected).toContain('шофьора')
  })

  it('picked: the driver takes them to Офис; Офис puts them in a shipment', () => {
    const driver = afterPickupStep('picked', base, today, { office: false })
    expect(driver.next[0]).toMatchObject({ who: 'Вие', you: true })
    expect(driver.expected).toContain('Офис')
    const office = afterPickupStep('picked', base, today, { office: true })
    expect(office.next.some(l => l.who === 'Офис' && l.you)).toBe(true)
    expect(office.expected).toContain('пратка за Ботев')
  })

  it('ship together skips choosing a driver; separately does not', () => {
    const together = afterPickupStep('ship', base, today, { office: true, together: true })
    expect(together.next.some(l => l.what.includes('куриер'))).toBe(false)
    expect(together.title).toContain('пратката за Ботев')
    const alone = afterPickupStep('ship', base, today, { office: true, together: false })
    expect(alone.next[0].what).toContain('куриер')
  })

  it('cancel leaves the goods where they are', () => {
    const i = afterPickupStep('cancel', base, today)
    expect(i.done).toContain('остават във Варна')
    expect(isEmpty(i)).toBe(false)
  })
})
