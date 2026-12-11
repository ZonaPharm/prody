import { describe, it, expect } from 'vitest'
import { externalShipmentsToAccept } from './external-storage'

describe('externalShipmentsToAccept', () => {
  it('only sent shipments to a външен склад', () => {
    const rows = [
      { id: 'a', status: 'sent', store: { is_external_storage: true, name: 'Телекомплект' } },
      { id: 'b', status: 'sent', store: { is_external_storage: false, name: 'Варна' } },
      { id: 'c', status: 'cancelled', store: { is_external_storage: true } },
      { id: 'd', status: 'sent', store: [{ is_external_storage: true }] },
      { id: 'e', status: 'sent', store: { name: 'Бургас' } }, // before the column exists
      { id: 'f', status: 'sent', store: null },
    ]
    expect(externalShipmentsToAccept(rows).map(r => r.id)).toEqual(['a', 'd'])
  })
})
