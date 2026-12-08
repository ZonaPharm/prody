import { describe, expect, it } from 'vitest'
import { approveMessage, parseApproveBody, previewApproval, previewText, shortText, type ApproveLine } from './approve'

const line = (id: string, product_id: string, requested: number, qty = requested, name = `Продукт ${product_id}`): ApproveLine =>
  ({ id, product_id, product_name: name, requested, qty })

const ID1 = '11111111-1111-4111-8111-111111111111'
const ID2 = '22222222-2222-4222-8222-222222222222'

describe('previewApproval', () => {
  it('makes the trip by itself when everything is free and nothing changed', () => {
    const p = previewApproval([line('a', 'p1', 3), line('b', 'p2', 4)], { p1: 3, p2: 10 })
    expect(p).toEqual({ changed: false, short: [], nothing: false, autoTrip: true })
  })

  it('counts the same product asked twice together', () => {
    const p = previewApproval([line('a', 'p1', 3), line('b', 'p1', 2)], { p1: 4 })
    expect(p.autoTrip).toBe(false)
    expect(p.short).toEqual([{ product_id: 'p1', name: 'Продукт p1', want: 5, free: 4 }])
  })

  it('does not make the trip when a number was changed, even if all is free', () => {
    const p = previewApproval([line('a', 'p1', 3, 2)], { p1: 10 })
    expect(p.changed).toBe(true)
    expect(p.autoTrip).toBe(false)
  })

  it('leaves a 0 out of the stock check and says when nothing is left', () => {
    expect(previewApproval([line('a', 'p1', 3, 0), line('b', 'p2', 1)], { p2: 1 }).short).toEqual([])
    expect(previewApproval([line('a', 'p1', 3, 0)], {}).nothing).toBe(true)
  })

  it('treats a product missing from Офис as 0 free', () => {
    expect(previewApproval([line('a', 'p1', 1)], {}).short[0].free).toBe(0)
  })
})

describe('previewText', () => {
  it('tells the admin what „Одобри“ will do', () => {
    expect(previewText(previewApproval([line('a', 'p1', 1)], { p1: 1 }), 'Ботев')).toContain('курсът за Ботев се прави сам')
    expect(previewText(previewApproval([line('a', 'p1', 2, 1)], { p1: 5 }), 'Ботев')).toContain('„Добави в курс“')
    expect(previewText(previewApproval([line('a', 'p1', 9, 9, 'Чай')], { p1: 2 }), 'Ботев')).toContain('„Чай“ искате 9, в Офис 2')
    expect(previewText(previewApproval([line('a', 'p1', 2, 0)], {}), 'Ботев')).toContain('ще бъде отказана')
  })
})

describe('shortText', () => {
  it('names up to three products and counts the rest', () => {
    const s = shortText([1, 2, 3, 4, 5].map(i => ({ name: `П${i}`, want: i, free: 0 })))
    expect(s).toBe('„П1“ искате 1, в Офис 0; „П2“ искате 2, в Офис 0; „П3“ искате 3, в Офис 0 и още 2')
  })
})

describe('approveMessage', () => {
  it('names the trip and the shipment when it was made', () => {
    const m = approveMessage({ accepted: 2, rejected: 0, changed: false, trip_made: true, reason: null,
      trip_number: 35, new_trip: true, shipment_number: 40, units: 7 }, 'Ботев')
    expect(m.title).toBe('Нов курс К-000035, пратка П-000040 за Ботев')
    expect(m.description).toBe('7 бр. чакат опаковане в Офис.')
    expect(approveMessage({ accepted: 1, rejected: 0, changed: false, trip_made: true, reason: null,
      trip_number: 35, new_trip: false, shipment_number: 40, units: 1 }, 'Ботев').title).toContain('Добавено в курс К-000035')
  })

  it('says why no trip was made', () => {
    expect(approveMessage({ accepted: 1, rejected: 0, changed: true, trip_made: false, reason: 'changed' }, 'Б').description)
      .toContain('„Добави в курс“')
    expect(approveMessage({ accepted: 1, rejected: 0, changed: false, trip_made: false, reason: 'short',
      short: [{ product_id: 'p', name: 'Чай', want: 5, free: 2 }] }, 'Б').description).toBe('Курсът не е направен: „Чай“ искате 5, в Офис 2.')
    expect(approveMessage({ accepted: 0, rejected: 2, changed: true, trip_made: false, reason: 'nothing' }, 'Б').title)
      .toBe('Заявката е отказана')
    expect(approveMessage({ accepted: 1, rejected: 0, changed: false, trip_made: false, reason: null }, 'Б'))
      .toEqual({ title: 'Заявката е одобрена' })
  })
})

describe('parseApproveBody', () => {
  it('accepts ids, numbers and the mode', () => {
    expect(parseApproveBody({ ids: [ID1, ID2, ID1], qty: { [ID1]: 0 }, mode: 'trip' }))
      .toEqual({ ok: true, ids: [ID1, ID2], qty: { [ID1]: 0 }, mode: 'trip' })
    expect(parseApproveBody({ ids: [ID1] })).toEqual({ ok: true, ids: [ID1], qty: {}, mode: 'auto' })
  })

  it('refuses what the database would refuse anyway', () => {
    expect(parseApproveBody({ ids: [] }).ok).toBe(false)
    expect(parseApproveBody({ ids: ['x'] }).ok).toBe(false)
    expect(parseApproveBody({ ids: [ID1], mode: 'ship' }).ok).toBe(false)
    expect(parseApproveBody({ ids: [ID1], qty: { [ID2]: 1 } }).ok).toBe(false)
    for (const v of [-1, 1.5, 'x', 100001]) expect(parseApproveBody({ ids: [ID1], qty: { [ID1]: v } }).ok).toBe(false)
    expect(parseApproveBody(null).ok).toBe(false)
  })
})
