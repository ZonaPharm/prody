import { describe, it, expect } from 'vitest'
import { dispatchSchema, formatDispatchNumber } from './schema'

const P = '11111111-1111-4111-8111-111111111111'
const S = '22222222-2222-4222-8222-222222222222'

describe('dispatchSchema', () => {
  it('takes a client, lines with or without a price', () => {
    const r = dispatchSchema.safeParse({ store_id: S, client_name: ' Аптека ', lines: [{ product_id: P, qty: 3 }, { product_id: P, qty: 1, unit_price: 2.5 }] })
    expect(r.success && r.data.client_name).toBe('Аптека')
  })
  it('refuses no client, no lines, 0 units', () => {
    expect(dispatchSchema.safeParse({ store_id: S, client_name: ' ', lines: [{ product_id: P, qty: 1 }] }).error?.issues[0].message).toBe('Напишете клиента')
    expect(dispatchSchema.safeParse({ store_id: S, client_name: 'К', lines: [] }).error?.issues[0].message).toBe('Добавете поне един продукт')
    expect(dispatchSchema.safeParse({ store_id: S, client_name: 'К', lines: [{ product_id: P, qty: 0 }] }).error?.issues[0].message).toBe('Бройките са поне 1')
  })
  it('numbers', () => {
    expect(formatDispatchNumber(7)).toBe('И-000007')
    expect(formatDispatchNumber(null)).toBe('')
  })
})
