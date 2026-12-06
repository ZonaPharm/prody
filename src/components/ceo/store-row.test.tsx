import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { StoreRow } from './store-row'
import type { Sum } from '@/lib/ceo/period-sums'

const sum = (over: Partial<Sum> = {}): Sum => ({
  revenue: 967, units: 89, days: 6, profit: 696, marginPct: 71.9, coverage: 100,
  prevRevenue: 1102, changePct: -12.3, ...over,
})

const row = (s: Sum, name = 'Ботев') =>
  renderToStaticMarkup(<StoreRow name={name} color="#257de0" href="/sales?store=1" sum={s} prevLabel="Предишен период" />)

/** The layout skeleton: tags with their classes and data attributes, no text, no badge. */
const skeleton = (html: string) => html
  .replace(/<span title="[^"]*" class="inline-flex[^"]*">.*?<\/span>(?=<\/div>)/, '<badge/>')
  .replace(/<span class="inline-flex[^"]*" title="[^"]*">.*?<\/span>(?=<\/div>)/, '<badge/>')
  .replace(/>[^<]+</g, '><')
  .replace(/ (title|href|style)="[^"]*"/g, '')

describe('StoreRow', () => {
  it('shows the figures under fixed labels', () => {
    const html = row(sum())
    for (const label of ['Оборот', 'Печалба', 'Марж', 'Бройки']) expect(html).toContain(`>${label}<`)
    expect(html).toContain('967 €')
    expect(html).toContain('696 €')
    expect(html).toContain('71,9 %')
    expect(html).toContain('−12,3 %')
  })

  it('keeps the same layout whatever the badge says (Пловдив: „няма с какво“)', () => {
    const base = skeleton(row(sum()))
    const none = row(sum({ changePct: null, prevRevenue: 0 }), 'Пловдив')
    expect(none).toContain('няма с какво')
    expect(skeleton(none)).toBe(base)
    expect(skeleton(row(sum({ changePct: 0.1 })))).toBe(base)
    expect(skeleton(row(sum({ changePct: 250, revenue: 123456, profit: null, marginPct: null })))).toBe(base)
  })

  it('puts Печалба, Марж and Бройки together in one three-column group on the phone', () => {
    const html = row(sum({ changePct: null }))
    const group = html.match(/<div class="col-span-2 grid grid-cols-3[^"]*">(.*)<\/div><\/div>$/)
    expect(group).not.toBeNull()
    expect(group![1].match(/data-figure="(\w+)"/g)).toEqual(['data-figure="profit"', 'data-figure="margin"', 'data-figure="units"'])
    expect(group![0]).toContain('md:contents')
  })

  it('never lets the badge wrap', () => {
    expect(row(sum({ changePct: null }))).toMatch(/whitespace-nowrap[^"]*"[^>]*><svg[^]*няма с какво/)
  })

  it('shows a dash where there is no purchase price', () => {
    const html = row(sum({ profit: null, marginPct: null }))
    expect(html.match(/>—</g)).toHaveLength(2)
  })
})
