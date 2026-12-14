import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createServerSupabaseClient: vi.fn() }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }))

import { readDevices } from './server'

/** A fake database that lacks some columns: a read naming one of them fails with 42703. */
function db(missing: string[]) {
  const asked: string[] = []
  const query = async (columns: string) => {
    asked.push(columns)
    const bad = missing.find(c => columns.split(', ').includes(c))
    return bad ? { data: null, error: { code: '42703' } } : { data: [{ id: 'd1' }], error: null }
  }
  return { asked, query }
}

describe('readDevices (columns added later are dropped while their migration is not run)', () => {
  it('reads everything in one go when all migrations ran', async () => {
    const { asked, query } = db([])
    const res = await readDevices(query, 'id, model')
    expect(res.error).toBeNull()
    expect(asked).toEqual(['id, model, card_manual, receipt_footer, receipt_seller_line'])
  })

  it('keeps the receipt text when only card_manual is missing (prod before 20270107)', async () => {
    const { asked, query } = db(['card_manual'])
    const res = await readDevices(query, 'id, model')
    expect(res.error).toBeNull()
    expect(asked.at(-1)).toBe('id, model, receipt_footer, receipt_seller_line')
  })

  it('reads the bare columns before both migrations', async () => {
    const { asked, query } = db(['card_manual', 'receipt_footer'])
    const res = await readDevices(query, 'id, model')
    expect(res.error).toBeNull()
    expect(asked.at(-1)).toBe('id, model')
  })

  it('passes other errors on without retrying', async () => {
    const asked: string[] = []
    const res = await readDevices(async (c: string) => { asked.push(c); return { data: null, error: { code: '42P01' } } }, 'id')
    expect(res.error?.code).toBe('42P01')
    expect(asked).toHaveLength(1)
  })
})
