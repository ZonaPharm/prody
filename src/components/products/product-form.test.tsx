import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {}, refresh: () => {}, back: () => {} }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))

import ProductForm from './product-form'

// 02.12.2026: the texts sellers see behind the „i“ on the till (description, how
// to use, ingredients, warnings) are edited in their own tab „Описание“.
function render(initialData?: Record<string, unknown>) {
  return renderToStaticMarkup(createElement(ProductForm, { categories: [], initialData } as never))
}

describe('product form: „Описание“ tab', () => {
  it('editing: a tab „Описание“ next to „Информация“; the description stays under „Информация“ too (label preview)', () => {
    const html = render({ id: 'p1', name: 'Крем', price: 5, description: 'Нощен крем' })
    const tabs = [...html.matchAll(/role="tab"[^>]*>([^<]+)</g)].map(m => m[1])
    expect(tabs).toEqual(['Информация', 'Описание', 'Етикет', 'За уебсайта'])
    // Only the open tab („Информация“) is drawn.
    expect(html).toContain('id="name"')
    expect(html).toContain('id="description"')
    // The seller texts are in the closed tab, not under „Информация“ or „За уебсайта“.
    expect(html).not.toContain('id="wp_usage"')
    expect(html).not.toContain('id="about_description"')
  })

  it('a new product (no tabs) still has its description in the one form', () => {
    const html = render()
    expect(html).not.toContain('role="tab"')
    expect(html).toContain('id="description"')
  })
})
