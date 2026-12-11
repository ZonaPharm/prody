import { describe, expect, it } from 'vitest'
import { requestStage, STAGE_LABEL, stepsDone, STEPS } from './stage'

describe('requestStage', () => {
  it('follows the real path: заявена → одобрена → в курс → на път → получена', () => {
    const path = [
      requestStage('pending'),
      requestStage('accepted'),
      requestStage('accepted', 'packing'),
      requestStage('in_transit', 'sent'),
      requestStage('confirmed', 'received'),
    ]
    expect(path.map(s => STAGE_LABEL[s])).toEqual(['Чака одобрение', 'Одобрена', 'В курс', 'На път', 'Получена'])
    expect(path.map(stepsDone)).toEqual([1, 2, 3, 4, 5])
  })

  it('a packed shipment is still „В курс“; a cancelled one is not', () => {
    expect(requestStage('accepted', 'packed')).toBe('in_trip')
    expect(requestStage('accepted', 'cancelled')).toBe('approved')
  })

  it('short receipt, rejection and the old statuses', () => {
    expect(STAGE_LABEL[requestStage('partial')]).toBe('Получена частично')
    expect(stepsDone(requestStage('rejected'))).toBe(1)
    expect(STAGE_LABEL[requestStage('delivered')]).toBe('Доставена')
    expect(STAGE_LABEL[requestStage('fulfilled')]).toBe('Получена')
    expect(requestStage('something new')).toBe('waiting')
  })

  it('five steps', () => {
    expect(STEPS).toHaveLength(5)
  })
})
