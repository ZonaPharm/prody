import { describe, expect, it } from 'vitest'
import { change, matches, normalizeOrder, sofiaDayTime, sourceName, sourceOf, summarize, type RawOrder } from './summary'

const attr = (o: Record<string, string>) => Object.entries(o).map(([k, value]) => ({ key: `_wc_order_attribution_${k}`, value }))

const order = (over: Partial<RawOrder> = {}): RawOrder => ({
  id: 1, number: '101', status: 'processing', date_created_gmt: '2026-12-10T10:00:00',
  total: '40.00', shipping_total: '5.00', discount_total: '0.00', currency: 'EUR', created_via: 'checkout',
  payment_method_title: 'Наложен платеж', billing: { city: 'София' }, shipping: { city: '' },
  coupon_lines: [], line_items: [{ name: 'Витамин C', quantity: 2, total: '35.00' }], refunds: [], meta_data: [],
  ...over,
})

const m = (o: Record<string, string>) => new Map(attr(o).map(x => [x.key, x.value]))

describe('sofiaDayTime', () => {
  it('turns the shop UTC time into the Sofia day', () => {
    // 22:30 UTC on 10.12 is already 11.12 in Sofia (UTC+2 in winter).
    expect(sofiaDayTime('2026-12-10T22:30:00')).toEqual({ day: '2026-12-11', time: '00:30' })
    // Summer: UTC+3.
    expect(sofiaDayTime('2026-07-01T21:15:00')).toEqual({ day: '2026-07-02', time: '00:15' })
    expect(sofiaDayTime('')).toEqual({ day: '', time: '' })
  })
})

describe('where an order came from', () => {
  it('names the usual sources', () => {
    expect(sourceName('l.facebook.com')).toBe('Facebook')
    expect(sourceName('https://www.google.bg/')).toBe('Google')
    expect(sourceName('ig')).toBe('Instagram')
    expect(sourceName('chatgpt.com')).toBe('ChatGPT')
    expect(sourceName('www.bezplatno.net')).toBe('bezplatno.net')
  })

  it('groups by the attribution type', () => {
    expect(sourceOf(m({ source_type: 'organic', utm_source: 'google' }), 'checkout')).toEqual({ key: 'Търсачка · Google', group: 'Търсачка', name: 'Google' })
    expect(sourceOf(m({ source_type: 'typein', utm_source: '(direct)' }), 'checkout').key).toBe('Директно')
    expect(sourceOf(m({ source_type: 'referral', utm_source: 'm.facebook.com' }), 'checkout').key).toBe('Социални мрежи · Facebook')
    expect(sourceOf(m({ source_type: 'referral', utm_source: 'forum.bg' }), 'checkout').key).toBe('Препратка от сайт · forum.bg')
    expect(sourceOf(m({ source_type: 'utm', utm_source: 'facebook', utm_medium: 'paid_social' }), 'checkout').key).toBe('Платена реклама · Facebook')
    expect(sourceOf(m({ source_type: 'utm', utm_source: 'google', utm_medium: 'cpc' }), 'checkout').key).toBe('Платена реклама · Google')
    expect(sourceOf(m({ source_type: 'utm', utm_source: 'brevo', utm_medium: 'email' }), 'checkout').key).toBe('Имейл · brevo')
    expect(sourceOf(m({ source_type: 'utm', utm_source: 'ig', utm_medium: 'bio' }), 'checkout').key).toBe('Социални мрежи · Instagram')
    expect(sourceOf(m({ source_type: 'utm', utm_source: 'partner', utm_medium: 'banner' }), 'checkout').key).toBe('Кампания (UTM) · partner')
    expect(sourceOf(m({ source_type: 'admin' }), 'admin').key).toBe('Въведена ръчно')
    expect(sourceOf(new Map(), 'admin').key).toBe('Въведена ръчно')
    expect(sourceOf(new Map(), 'checkout').key).toBe('Неизвестно')
  })
})

describe('normalizeOrder', () => {
  it('keeps no personal data and reads campaign, coupons, refunds', () => {
    const o = normalizeOrder(order({
      total: '50.00', discount_total: '5.00',
      coupon_lines: [{ code: 'zima10', discount: '5.00' }],
      refunds: [{ total: '-10.00' }],
      billing: { city: 'варна', first_name: 'Иван', email: 'x@y.bg' } as RawOrder['billing'],
      meta_data: [...attr({ source_type: 'utm', utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'Зима 2026', device_type: 'Mobile' }), { key: 'pys_enrich_data', value: { a: 1 } }],
    }))
    expect(o).toMatchObject({
      number: '101', day: '2026-12-10', time: '12:00', counted: true,
      value: 40, refunded: 10, discount: 5, campaign: 'Зима 2026', coupons: ['zima10'],
      city: 'Варна', device: 'Телефон', payment: 'Наложен платеж',
      items: [{ name: 'Витамин C', qty: 2, value: 35 }],
    })
    expect(JSON.stringify(o)).not.toMatch(/Иван|x@y\.bg|pys/)
  })

  it('counts only paid or waiting orders', () => {
    for (const s of ['processing', 'completed', 'on-hold']) expect(normalizeOrder(order({ status: s })).counted).toBe(true)
    for (const s of ['pending', 'failed', 'cancelled', 'refunded', 'checkout-draft']) expect(normalizeOrder(order({ status: s })).counted).toBe(false)
  })
})

describe('summarize', () => {
  const orders = [
    normalizeOrder(order({ id: 1, date_created_gmt: '2026-12-01T09:00:00', total: '30', meta_data: attr({ source_type: 'organic', utm_source: 'google' }) })),
    normalizeOrder(order({ id: 2, date_created_gmt: '2026-12-01T15:00:00', total: '70', coupon_lines: [{ code: 'ZIMA10' }], meta_data: attr({ source_type: 'typein' }) })),
    normalizeOrder(order({ id: 3, date_created_gmt: '2026-12-03T08:00:00', total: '50', billing: { city: 'Варна' }, meta_data: attr({ source_type: 'utm', utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'zima' }) })),
    normalizeOrder(order({ id: 4, date_created_gmt: '2026-12-03T08:30:00', total: '99', status: 'cancelled' })),
    normalizeOrder(order({ id: 5, date_created_gmt: '2026-12-02T08:30:00', total: '20', status: 'refunded', refunds: [{ total: '-20' }] })),
    // Outside the range.
    normalizeOrder(order({ id: 6, date_created_gmt: '2026-12-05T08:00:00', total: '1000' })),
  ]
  const s = summarize(orders, { from: '2026-12-01', to: '2026-12-03' })

  it('sums the counted orders', () => {
    expect(s.totals).toMatchObject({ orders: 3, value: 150, avg: 50, campaignOrders: 2, campaignValue: 120 })
    expect(s.notCounted).toEqual([
      { status: 'cancelled', label: 'Отказана', orders: 1, value: 99 },
      { status: 'refunded', label: 'Върната', orders: 1, value: 20 },
    ])
  })

  it('has every day of the range, also empty ones', () => {
    expect(s.byDay).toEqual([
      { day: '2026-12-01', orders: 2, value: 100 },
      { day: '2026-12-02', orders: 0, value: 0 },
      { day: '2026-12-03', orders: 1, value: 50 },
    ])
  })

  it('splits by source, campaign, coupon and city, largest first', () => {
    expect(s.byGroup.map(r => [r.label, r.orders, r.value])).toEqual([['Директно', 1, 70], ['Платена реклама', 1, 50], ['Търсачка', 1, 30]])
    expect(s.byCampaign.map(r => r.label)).toEqual(['zima'])
    expect(s.byCoupon).toEqual([{ key: 'zima10', label: 'ZIMA10', orders: 1, value: 70 }])
    expect(s.byCity.map(r => [r.label, r.value])).toEqual([['София', 100], ['Варна', 50]])
    expect(s.topProducts[0]).toMatchObject({ label: 'Витамин C', qty: 6, orders: 3 })
  })

  it('drill-down filters match the rows', () => {
    expect(orders.filter(o => matches(o, { kind: 'day', value: '2026-12-01' })).map(o => o.id)).toEqual([1, 2])
    expect(orders.filter(o => matches(o, { kind: 'coupon', value: 'zima10' })).map(o => o.id)).toEqual([2])
    expect(orders.filter(o => matches(o, { kind: 'group', value: 'Платена реклама' })).map(o => o.id)).toEqual([3])
    expect(orders.filter(o => matches(o, { kind: 'city', value: 'варна' })).map(o => o.id)).toEqual([3])
    expect(orders.filter(o => matches(o, { kind: 'status', value: 'cancelled' })).map(o => o.id)).toEqual([4])
  })
})

describe('change', () => {
  it('is null without a period to compare with', () => {
    expect(change(10, 0)).toBeNull()
    expect(change(15, 10)).toBe(50)
  })
})
