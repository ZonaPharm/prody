import { describe, expect, it } from 'vitest'
import { linkedRefusal, type RequestShipment } from './linked'

const ship = (shipment_status: string): RequestShipment =>
  ({ shipment_id: 's', shipment_number: 40, shipment_status, trip_id: 't', trip_number: 35 })

describe('linkedRefusal', () => {
  it('lets every step through for a request without a shipment, or with a cancelled one', () => {
    for (const step of ['ship', 'deliver', 'fulfill', 'reject', 'confirm'] as const) {
      expect(linkedRefusal(step, null)).toBeNull()
      expect(linkedRefusal(step, ship('cancelled'))).toBeNull()
    }
  })

  it('refuses the old single steps: the shipment moves the stock', () => {
    for (const step of ['ship', 'deliver', 'fulfill'] as const) {
      expect(linkedRefusal(step, ship('packing'))).toBe('Заявката е в курс К-000035, пратка П-000040: тя се движи с пратката, без отделна стъпка.')
    }
  })

  it('sends the seller to „Пратки“ to receive it', () => {
    expect(linkedRefusal('confirm', ship('sent'))).toBe('Тази заявка идва с пратка П-000040: приемете пратката в „Пратки“.')
  })

  it('rejecting: first off the trip while packing, never once it left', () => {
    expect(linkedRefusal('reject', ship('packed'))).toContain('първо махнете пратката от курса')
    expect(linkedRefusal('reject', ship('sent'))).toBe('Заявката вече тръгна с пратка П-000040.')
  })
})
