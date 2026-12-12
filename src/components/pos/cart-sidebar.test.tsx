import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { CartSidebar } from './cart-sidebar'
import { ChangeBanner } from './change-banner'

// 06.12.2026 (frequent actions audit): on a computer a sale took „Завърши
// продажба“ and then a second window „Кеш / Карта“. Now the cart has the two
// payment buttons itself, as on the phone: one click records the sale. The
// number of pieces can be typed („10“) and − / + are big enough to hit.

const item = (id: string, qty: number) => ({
  product: { id, name: `Продукт ${id}`, price: 2.5, quantity_on_hand: 9, category_id: null },
  qty,
})

function render(items: ReturnType<typeof item>[], submitting = false) {
  return renderToStaticMarkup(createElement(CartSidebar, {
    items, onAdd: () => {}, onRemove: () => {}, onSetQty: () => {}, onSubmit: () => {}, submitting,
  }))
}

describe('computer till cart', () => {
  it('pays in cash or by card straight from the cart', () => {
    const html = render([item('a', 1)])
    expect(html).toContain('data-testid="pay-cash"')
    expect(html).toContain('data-testid="pay-card"')
    expect(html).not.toContain('Завърши продажба')
  })

  it('shows the payment buttons switched off while the cart is empty', () => {
    const html = render([])
    expect(html).toMatch(/<button[^>]*data-testid="pay-cash"[^>]*disabled=""/)
  })

  it('lets the number of pieces be typed', () => {
    const html = render([item('a', 3)])
    expect(html).toMatch(/<input[^>]*inputMode="numeric"[^>]*data-testid="cart-qty"[^>]*value="3"/)
  })

  it('has − and + of a size a mouse hits easily', () => {
    const html = render([item('a', 1)])
    expect(html).toMatch(/aria-label="Едно по-малко"/)
    expect(html).not.toMatch(/class="[^"]*\bh-6 w-6\b/)
  })

  it('shows only „Записване…“ while the sale is being recorded', () => {
    const html = render([item('a', 1)], true)
    expect(html).toContain('Записване…')
    expect(html).not.toContain('data-testid="pay-cash"')
  })
})

// 11.12.2026 (Владимир): when the customer pays in cash, the seller taps the note
// they gave and the till shows the change. The note itself records the sale, so
// it is never an extra tap; „В брой“ alone stays the exact sum.
describe('money given in cash', () => {
  it('offers the notes the customer is likely to give, and a box for any other sum', () => {
    // 2 × 2.50 = 5.00 → 10, 20, 50 (5 itself is „В брой“)
    const html = render([item('a', 2)])
    expect(html).toContain('data-testid="cash-given"')
    const notes = [...html.matchAll(/data-testid="cash-note"[^>]*>([^<]+)</g)].map(m => m[1])
    expect(notes).toEqual(['10 €', '20 €', '50 €'])
    expect(html).toContain('data-testid="cash-other"')
  })

  it('is not there with an empty cart or while the sale is recorded', () => {
    expect(render([])).not.toContain('data-testid="cash-given"')
    expect(render([item('a', 1)], true)).not.toContain('data-testid="cash-given"')
  })
})

describe('change banner', () => {
  it('shows the change big, with what was given and the bill', () => {
    const html = renderToStaticMarkup(createElement(ChangeBanner, { shown: { total: 15.55, given: 20, change: 4.45 } }))
    expect(html).toMatch(/data-testid="change-amount"[^>]*>4,45 €</)
    expect(html).toContain('Дадени 20,00 €')
    expect(html).toContain('Сметка 15,55 €')
  })

  it('shows nothing without a change', () => {
    expect(renderToStaticMarkup(createElement(ChangeBanner, { shown: null }))).toBe('')
  })
})
