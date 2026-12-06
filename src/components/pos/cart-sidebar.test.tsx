import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { CartSidebar } from './cart-sidebar'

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
