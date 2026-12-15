import { describe, expect, it } from 'vitest'
import { batchLot, expiryDots, expiryTone, formatExpiry, lotLabel, lotOf, lotsInStock, parseExpiry, withoutDeliveryLot } from './lots'

describe('parseExpiry', () => {
  it('reads a month as its last day', () => {
    expect(parseExpiry('05.2027')).toEqual({ ok: true, iso: '2027-05-31' })
    expect(parseExpiry('5/27')).toEqual({ ok: true, iso: '2027-05-31' })
    expect(parseExpiry('02-2028')).toEqual({ ok: true, iso: '2028-02-29' })
    expect(parseExpiry(' 11.26 ')).toEqual({ ok: true, iso: '2026-11-30' })
  })
  it('reads full dates', () => {
    expect(parseExpiry('15.05.2027')).toEqual({ ok: true, iso: '2027-05-15' })
    expect(parseExpiry('1.6.27')).toEqual({ ok: true, iso: '2027-06-01' })
    expect(parseExpiry('2027-05-15')).toEqual({ ok: true, iso: '2027-05-15' })
  })
  it('empty is no date, and fine', () => {
    expect(parseExpiry('')).toEqual({ ok: true, iso: null })
    expect(parseExpiry('   ')).toEqual({ ok: true, iso: null })
  })
  it('refuses what is not a date', () => {
    for (const t of ['13.2027', '31.02.2027', 'май 2027', '2027', '00.2027', '05.1999', '32.01.2027', 'abc']) {
      expect(parseExpiry(t)).toEqual({ ok: false })
    }
  })
})

describe('formatExpiry', () => {
  it('shows the month when the date is the last day of a month', () => {
    expect(formatExpiry('2027-05-31')).toBe('05.2027')
    expect(formatExpiry('2028-02-29')).toBe('02.2028')
  })
  it('shows the day otherwise', () => {
    expect(formatExpiry('2027-05-15')).toBe('15.05.2027')
    expect(formatExpiry('2027-02-28')).toBe('02.2027')
    expect(formatExpiry('2028-02-28')).toBe('28.02.2028')
  })
})

describe('expiryTone', () => {
  it('red after the date, amber within 90 days, else ok', () => {
    expect(expiryTone('2026-12-02', '2026-12-03')).toBe('expired')
    expect(expiryTone('2026-12-03', '2026-12-03')).toBe('soon')
    expect(expiryTone('2027-03-03', '2026-12-03')).toBe('soon')
    expect(expiryTone('2027-03-04', '2026-12-03')).toBe('ok')
  })
})

describe('lotsInStock', () => {
  it('groups by lot and date, soonest first, counts per store, leaves out empty and sold-out batches', () => {
    const lots = lotsInStock([
      { quantity_remaining: 3, store_name: 'Варна', lot_number: 'B', expiry_date: '2027-09-30' },
      { quantity_remaining: 2, store_name: 'Офис', lot_number: 'A', expiry_date: '2027-05-31' },
      { quantity_remaining: 4, store_name: 'Варна', lot_number: 'A', expiry_date: '2027-05-31' },
      { quantity_remaining: 1, store_name: 'Варна', lot_number: 'A', expiry_date: '2027-05-31' },
      { quantity_remaining: 0, store_name: 'Варна', lot_number: 'OLD', expiry_date: '2026-01-31' },
      { quantity_remaining: 9, store_name: 'Варна', lot_number: null, expiry_date: null },
      { quantity_remaining: 5, store_name: 'Пловдив', lot_number: 'C', expiry_date: null },
    ])
    expect(lots).toEqual([
      { lot_number: 'A', expiry_date: '2027-05-31', qty: 7, stores: [{ store_name: 'Офис', qty: 2 }, { store_name: 'Варна', qty: 5 }] },
      { lot_number: 'B', expiry_date: '2027-09-30', qty: 3, stores: [{ store_name: 'Варна', qty: 3 }] },
      { lot_number: 'C', expiry_date: null, qty: 5, stores: [{ store_name: 'Пловдив', qty: 5 }] },
    ])
  })
  it('is empty when nothing has a lot or a date', () => {
    expect(lotsInStock([{ quantity_remaining: 4, store_name: 'Варна' }])).toEqual([])
  })
})

describe('lotLabel / lotOf', () => {
  it('says only what is there', () => {
    expect(lotLabel({ lot_number: 'A1', expiry_date: '2027-05-31' })).toBe('Партида A1 · годен до 05.2027')
    expect(lotLabel({ lot_number: null, expiry_date: '2027-05-15' })).toBe('Годен до 15.05.2027')
    expect(lotLabel({ lot_number: 'A1', expiry_date: null })).toBe('Партида A1')
  })
  it('reads the embedded delivery line as object or list', () => {
    expect(lotOf({ lot_number: 'X', expiry_date: '2027-01-31' })).toEqual({ lot_number: 'X', expiry_date: '2027-01-31' })
    expect(lotOf([{ lot_number: 'X', expiry_date: null }])).toEqual({ lot_number: 'X', expiry_date: null })
    expect(lotOf(null)).toEqual({ lot_number: null, expiry_date: null })
  })
})

describe('batchLot', () => {
  it('a delivery line wins, even an empty one; no line takes the product values', () => {
    const old = { lot_number: 'OLD', expiry_date: '2027-01-31' }
    expect(batchLot({ lot_number: 'D', expiry_date: null }, old)).toEqual({ lot_number: 'D', expiry_date: null })
    expect(batchLot({ lot_number: null, expiry_date: null }, old)).toEqual({ lot_number: null, expiry_date: null })
    expect(batchLot(null, old)).toEqual(old)
    expect(batchLot([], old)).toEqual(old)
    expect(batchLot(null, null)).toEqual({ lot_number: null, expiry_date: null })
    expect(withoutDeliveryLot({ legacy_lot_number: 'X', legacy_expiry_date: null })).toEqual({ lot_number: 'X', expiry_date: null })
  })
})

describe('expiryDots (телефонът няма точка)', () => {
  it('слага точките сам, докато се пишат цифри', () => {
    expect(expiryDots('0')).toBe('0')
    expect(expiryDots('05')).toBe('05')
    expect(expiryDots('052')).toBe('05.2')
    expect(expiryDots('0527')).toBe('05.27')
    expect(expiryDots('05202')).toBe('05.202')
    expect(expiryDots('052027')).toBe('05.2027')
    expect(expiryDots('310527')).toBe('31.05.27')
    expect(expiryDots('3105202')).toBe('31.05.202')
    expect(expiryDots('31052027')).toBe('31.05.2027')
    expect(expiryDots('310520279')).toBe('31.05.2027')
  })
  it('продължава след сложените точки и при триене', () => {
    expect(expiryDots('05.2027')).toBe('05.2027')
    expect(expiryDots('05.202')).toBe('05.202')
    expect(expiryDots('31.05.2027')).toBe('31.05.2027')
    expect(expiryDots('31.05.20271')).toBe('31.05.2027')
    expect(expiryDots('05.')).toBe('05')
  })
  it('оставя написаното с точки на ръка', () => {
    expect(expiryDots('5.2027')).toBe('5.2027')
    expect(expiryDots('5/27')).toBe('5/27')
    expect(expiryDots('31.5.27')).toBe('31.5.27')
    expect(expiryDots('2027-05-31')).toBe('2027-05-31')
    expect(expiryDots('05,2027 г')).toBe('05.2027')
    expect(expiryDots('5,27')).toBe('5.27')
  })
  it('каквото излезе, се чете като срок', () => {
    for (const [typed, iso] of [['052027', '2027-05-31'], ['0527', '2027-05-31'], ['310527', '2027-05-31'], ['15052027', '2027-05-15'], ['022028', '2028-02-29']]) {
      const p = parseExpiry(expiryDots(typed))
      expect(p).toEqual({ ok: true, iso })
    }
  })
})
