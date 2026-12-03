import { describe, expect, it } from 'vitest'
import { mergeRows, sumPeriod, type SumRow } from './period-sums'

const r = (p: Partial<SumRow>): SumRow => ({ sale_date: '2026-12-01', store_id: 'a', sold_by: 'ana', revenue: 0, ...p })

describe('period sums', () => {
  it('joins units and cost of the same day, store and seller', () => {
    const rows = mergeRows(
      [r({ revenue: 100, units: 4 }), r({ sold_by: null, revenue: 10, units: 1 })],
      [r({ revenue: 100, revenue_with_cost: 80, cost: 50 }), r({ sale_date: '2026-12-02', revenue: 5, revenue_with_cost: 5, cost: 2 })],
    )
    expect(rows).toHaveLength(3)
    expect(rows.find(x => x.sold_by === 'ana' && x.sale_date === '2026-12-01')).toMatchObject({ units: 4, revenue_with_cost: 80, cost: 50 })
  })

  it('sums per seller with profit, margin, days and the change against before', () => {
    const cur = mergeRows(
      [r({ revenue: 100, units: 4 }), r({ sale_date: '2026-12-02', revenue: 50, units: 2 }), r({ sold_by: 'ivo', store_id: 'b', revenue: 30, units: 1 })],
      [r({ revenue: 100, revenue_with_cost: 100, cost: 60 }), r({ sale_date: '2026-12-02', revenue: 50, revenue_with_cost: 0, cost: 0 })],
    )
    const prev = [r({ sale_date: '2026-11-01', revenue: 120 }), r({ sold_by: 'ivo', store_id: 'b', revenue: 0 })]
    const s = sumPeriod(cur, prev, 'sold_by')
    expect(s.rows.ana).toMatchObject({ revenue: 150, units: 6, days: 2, profit: 40, marginPct: 40, coverage: 66.7, prevRevenue: 120, changePct: 25 })
    expect(s.rows.ivo).toMatchObject({ revenue: 30, profit: null, changePct: null })
    expect(s.total).toMatchObject({ revenue: 180, units: 7 })
    expect(sumPeriod(cur, prev, 'store_id').rows.b.revenue).toBe(30)
  })
})
