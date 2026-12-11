import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { PaymentBadge, TodayTotals } from './today-totals'

// 11.12.2026 (Владимир): sellers see on the till what they took today in cash
// and by card, without going to „Моите продажби“; there each sale says how it was paid.

const sums = { cash: 37.3, card: 29.8, other: 0, total: 67.1, sales: 5 }

describe('„Днес продадохте“ on the till', () => {
  it('shows cash, card and the total', () => {
    const html = renderToStaticMarkup(createElement(TodayTotals, { sums }))
    expect(html).toContain('Днес продадохте · 5 продажби')
    expect(html).toMatch(/data-testid="today-cash"[^>]*>37\.30 €/)
    expect(html).toMatch(/data-testid="today-card"[^>]*>29\.80 €/)
    expect(html).toMatch(/data-testid="today-total"[^>]*>67\.10 €/)
  })

  it('shows dots, not zeros, before the first answer', () => {
    const html = renderToStaticMarkup(createElement(TodayTotals, { sums: null }))
    expect(html).toMatch(/data-testid="today-cash"[^>]*>…/)
    expect(html).not.toContain('0.00 €')
  })

  it('mentions a legacy transfer that is in the total', () => {
    const html = renderToStaticMarkup(createElement(TodayTotals, { sums: { ...sums, other: 5, total: 72.1 } }))
    expect(html).toContain('5.00 € с превод')
  })

  it('can leave the count out (Моите продажби counts itself)', () => {
    const html = renderToStaticMarkup(createElement(TodayTotals, { sums, title: 'За периода', showCount: false }))
    expect(html).toContain('За периода')
    expect(html).not.toContain('продажби')
  })
})

describe('payment of each sale in „Моите продажби“', () => {
  it('says В брой, Карта or Превод', () => {
    expect(renderToStaticMarkup(createElement(PaymentBadge, { method: 'cash' }))).toContain('В брой')
    expect(renderToStaticMarkup(createElement(PaymentBadge, { method: null }))).toContain('В брой')
    expect(renderToStaticMarkup(createElement(PaymentBadge, { method: 'card' }))).toContain('Карта')
    expect(renderToStaticMarkup(createElement(PaymentBadge, { method: 'transfer' }))).toContain('Превод')
  })
})
