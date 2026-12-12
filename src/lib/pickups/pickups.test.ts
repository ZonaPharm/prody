import { describe, expect, it } from 'vitest'
import {
  formatPickupNumber, isOpen, pickupSummary, pickupTasks, proposePickupTrip, proposeShipTrip, stageIndex, stageLabel,
  type OpenTrip, type Pickup,
} from './pickups'

const TODAY = '2026-12-11'

const pickup = (over: Partial<Pickup> = {}): Pickup => ({
  id: 'pk1', number: 7, status: 'approved',
  from_store_id: 'botev', from_name: 'Ботев', to_store_id: 'varna', to_name: 'Варна',
  lines: [{ product_id: 'p1', name: 'Крем', qty: 8, picked_qty: null }, { product_id: 'p2', name: 'Сапун', qty: 2, picked_qty: null }],
  driver_id: 'ivo', driver_name: 'Ивайло', planned_date: '2026-12-12',
  trip_id: null, trip_number: null, shipment_id: null, shipment_number: null, shipment_status: null, shipment_trip_id: null,
  created_at: '2026-12-11T10:00:00Z', cancel_reason: null,
  ...over,
})

const trip = (over: Partial<OpenTrip>): OpenTrip => ({
  id: 't', number: 1, driver_id: 'ivo', driver_name: 'Ивайло', planned_date: '2026-12-12', carrier: null, shipments: [], ...over,
})

describe('stages', () => {
  it('follows the real path', () => {
    expect(stageLabel(pickup())).toBe('Одобрено')
    expect(stageLabel(pickup({ status: 'set_aside' }))).toBe('Отделено')
    expect(stageLabel(pickup({ status: 'picked' }))).toBe('Взето')
    expect(stageLabel(pickup({ status: 'shipped', shipment_status: 'packing' }))).toBe('В пратка')
    expect(stageLabel(pickup({ status: 'shipped', shipment_status: 'sent' }))).toBe('На път')
    expect(stageLabel(pickup({ status: 'shipped', shipment_status: 'received' }))).toBe('Прието')
    expect(stageLabel(pickup({ status: 'cancelled' }))).toBe('Отказано')
    expect(stageIndex(pickup({ status: 'cancelled' }))).toBe(-1)
  })

  it('is open until B received it', () => {
    expect(isOpen(pickup())).toBe(true)
    expect(isOpen(pickup({ status: 'shipped', shipment_status: 'sent' }))).toBe(true)
    expect(isOpen(pickup({ status: 'shipped', shipment_status: 'received_with_issues' }))).toBe(false)
    expect(isOpen(pickup({ status: 'cancelled' }))).toBe(false)
  })

  it('numbers and summary', () => {
    expect(formatPickupNumber(7)).toBe('В-000007')
    expect(pickupSummary(pickup())).toBe('Ботев → Варна · 2 продукта, 10 бр. · Одобрено')
  })
})

describe('proposals', () => {
  it('takes from A with our own trip that goes there anyway, the earliest', () => {
    const trips = [
      trip({ id: 'late', number: 3, planned_date: '2026-12-15', shipments: [{ store_id: 'botev', status: 'packing' }] }),
      trip({ id: 'soon', number: 4, planned_date: '2026-12-12', shipments: [{ store_id: 'botev', status: 'packed' }] }),
      trip({ id: 'courier', number: 5, planned_date: '2026-12-11', carrier: 'econt', shipments: [{ store_id: 'botev', status: 'packing' }] }),
      trip({ id: 'past', number: 6, planned_date: '2026-12-01', shipments: [{ store_id: 'botev', status: 'packing' }] }),
      trip({ id: 'other', number: 7, planned_date: '2026-12-11', shipments: [{ store_id: 'varna', status: 'packing' }] }),
    ]
    expect(proposePickupTrip(trips, 'botev', TODAY)?.id).toBe('soon')
    expect(proposePickupTrip(trips, 'burgas', TODAY)).toBeNull()
  })

  it('puts the goods for B together with a shipment to B still in Офис', () => {
    const trips = [
      trip({ id: 'a', number: 3, planned_date: '2026-12-14', shipments: [{ store_id: 'varna', status: 'packing' }] }),
      trip({ id: 'b', number: 4, planned_date: '2026-12-13', carrier: 'pigeon', shipments: [{ store_id: 'varna', status: 'packed' }] }),
      trip({ id: 'c', number: 5, planned_date: '2026-12-12', shipments: [{ store_id: 'varna', status: 'cancelled' }] }),
    ]
    expect(proposeShipTrip(trips, 'varna')?.id).toBe('b')
    expect(proposeShipTrip(trips, 'burgas')).toBeNull()
  })
})

describe('tasks', () => {
  it('store A sets aside, the driver takes', () => {
    const seller = pickupTasks([pickup()], { userId: 'mimi', storeId: 'botev', office: false }, TODAY)
    expect(seller.map(t => t.key)).toEqual(['pickup-aside-pk1'])
    expect(seller[0]).toMatchObject({ title: 'Отделете за Варна: 2 продукта, 10 бр.', href: '/my-pickups/pk1', cta: 'Отделих ги' })

    const driver = pickupTasks([pickup()], { userId: 'ivo', storeId: 'zaimov', office: false }, TODAY)
    expect(driver.map(t => t.key)).toEqual(['pickup-take-pk1'])
    expect(driver[0].title).toBe('Вземете от Ботев: 2 продукта, 10 бр.')
    expect(driver[0].detail).toContain('Още не са отделени')
  })

  it('Офис chooses the driver when nobody is set, and puts it in a shipment after', () => {
    const office = { userId: 'nasi', storeId: null, office: true }
    expect(pickupTasks([pickup({ driver_id: null, driver_name: null })], office, TODAY).map(t => t.key)).toEqual(['pickup-plan-pk1'])
    expect(pickupTasks([pickup()], office, TODAY)).toEqual([])
    const picked = pickup({ status: 'picked', lines: [{ product_id: 'p1', name: 'Крем', qty: 8, picked_qty: 6 }, { product_id: 'p2', name: 'Сапун', qty: 2, picked_qty: 0 }] })
    const t = pickupTasks([picked], office, TODAY)
    expect(t.map(x => x.key)).toEqual(['pickup-ship-pk1'])
    expect(t[0].items).toEqual(['Крем — 6 бр.'])
    expect(t[0].detail).toContain('1 продукт, 6 бр.')
  })

  it('a late pickup is late; done ones give nothing', () => {
    const t = pickupTasks([pickup({ status: 'set_aside', planned_date: '2026-12-10' })], { userId: 'ivo', storeId: null, office: false }, TODAY)
    expect(t[0].tone).toBe('late')
    expect(t[0].detail).toContain('Отделени са')
    expect(pickupTasks([pickup({ status: 'shipped' }), pickup({ status: 'cancelled' })], { userId: 'ivo', storeId: 'botev', office: true }, TODAY)).toEqual([])
  })
})

describe('who may', () => {
  const p = pickup()
  it('store A sets aside, the driver takes, Офис does all', async () => {
    const { mayDo } = await import('./pickups')
    const seller = { userId: 'mimi', storeId: 'botev', office: false }
    const other = { userId: 'x', storeId: 'varna', office: false }
    const driver = { userId: 'ivo', storeId: null, office: false }
    const office = { userId: 'nasi', storeId: null, office: true }
    expect(mayDo('set_aside', p, seller)).toBe(true)
    expect(mayDo('set_aside', p, other)).toBe(false)
    expect(mayDo('picked', p, seller)).toBe(false)
    expect(mayDo('picked', p, driver)).toBe(true)
    expect(mayDo('ship', p, office)).toBe(false)
    expect(mayDo('ship', { ...p, status: 'picked' }, office)).toBe(true)
    expect(mayDo('cancel', p, office)).toBe(true)
    expect(mayDo('cancel', { ...p, status: 'picked' }, office)).toBe(false)
    expect(mayDo('plan', p, driver)).toBe(false)
  })
})
