import { describe, expect, it } from 'vitest'
import { carrierName, isCarrier, normaliseWaybill, sentLabel, trackingUrl, whereabouts } from './carriers'

describe('carriers', () => {
  it('knows the three couriers and names our own driver', () => {
    expect(isCarrier('econt')).toBe(true)
    expect(isCarrier('dhl')).toBe(false)
    expect(isCarrier(null)).toBe(false)
    expect(carrierName('speedy')).toBe('Спиди')
    expect(carrierName(null)).toBe('наш шофьор')
  })

  it('checks a waybill number like the database', () => {
    expect(normaliseWaybill(' 1050012345 ')).toBe('1050012345')
    expect(normaliseWaybill('PX-77')).toBe('PX-77')
    expect(normaliseWaybill('')).toBeNull()
    expect(normaliseWaybill('12 34')).toBeNull()
    expect(normaliseWaybill('я123')).toBeNull()
    expect(normaliseWaybill('1'.repeat(41))).toBeNull()
  })

  it('links to the courier tracking page', () => {
    expect(trackingUrl('econt', '1050012345')).toBe('https://www.econt.com/services/track-shipment/1050012345')
    expect(trackingUrl('speedy', '600')).toBe('https://www.speedy.bg/bg/track-shipment?shipmentNumber=600')
    expect(trackingUrl('pigeon', 'PX-1')).toBe('https://track.pigeonexpress.com/')
    expect(trackingUrl(null, '1')).toBeNull()
    expect(trackingUrl('econt', null)).toBeNull()
  })

  it('says where a sent shipment is', () => {
    expect(whereabouts({ carrier: null, arrived_at: '2026-12-03' })).toBe('with_driver')
    expect(whereabouts({ carrier: 'econt', arrived_at: null })).toBe('with_courier')
    expect(whereabouts({ carrier: 'econt', arrived_at: '2026-12-03' })).toBe('arrived')
    expect(sentLabel({ carrier: null })).toBe('На път')
    expect(sentLabel({ carrier: 'econt', arrived_at: null })).toBe('Изпратена · Еконт')
    expect(sentLabel({ carrier: 'pigeon', arrived_at: '2026-12-03' })).toBe('Получена · за проверка')
  })
})
