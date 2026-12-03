import { describe, expect, it } from 'vitest'
import { handoverMissing, handoverText, hoursText } from './handover'

const TODAY = '2026-12-03'

describe('handover', () => {
  it('says how the boxes reach the courier', () => {
    expect(handoverText({ mode: 'dropoff', date: '2026-12-04', from: '10:00:00', to: '12:00', office: 'Еконт София – Център' }, 'econt', TODAY))
      .toBe('Занасяме в офис Еконт София – Център, утре 10:00–12:00')
    expect(handoverText({ mode: 'pickup', date: '2026-12-03', from: '13:00', to: '17:00' }, 'speedy', TODAY))
      .toBe('Спиди идва в Офис днес 13:00–17:00')
    expect(handoverText({ mode: 'dropoff', date: null, from: null, to: null }, 'pigeon')).toBe('Занасяме в офис на Пиджън')
    expect(handoverText({ mode: null, date: null, from: null, to: null })).toBe('Предаването не е избрано')
    expect(hoursText('09:05', null)).toBe('от 9:05')
  })

  it('lists what is missing', () => {
    expect(handoverMissing({ mode: null, date: null, from: null, to: null })).toEqual(['как стига до куриера'])
    expect(handoverMissing({ mode: 'dropoff', date: null, from: null, to: null, person: null })).toEqual(['офис', 'ден', 'кой отговаря'])
    expect(handoverMissing({ mode: 'pickup', date: '2026-12-04', from: '10:00', to: null, person: 'Ивайло' })).toEqual(['часове'])
    expect(handoverMissing({ mode: 'pickup', date: '2026-12-04', from: '10:00', to: '12:00', person: 'Ивайло' })).toEqual([])
  })
})
