import { describe, expect, it } from 'vitest'
import { SALES_TIP_MAX, cleanSalesTip, salesTipMessages } from './sales-tip'

describe('salesTipMessages', () => {
  it('gives the model the name and only the texts that are filled in', () => {
    const [sys, user] = salesTipMessages({ name: 'Крем X', description: 'За суха кожа', usage: '' })
    expect(sys.role).toBe('system')
    expect(String(user.content)).toContain('Продукт: Крем X')
    expect(String(user.content)).toContain('Описание: За суха кожа')
    expect(String(user.content)).not.toContain('Начин на употреба')
  })
})

describe('cleanSalesTip', () => {
  it('drops quotes and markdown', () => {
    expect(cleanSalesTip('„**Предложете** го при суха кожа.“')).toBe('Предложете го при суха кожа.')
  })
  it('keeps it within the limit, at a sentence end', () => {
    const long = `Първо изречение е тук. ${'дума '.repeat(100)}`
    const t = cleanSalesTip(long)
    expect(t.length).toBeLessThanOrEqual(SALES_TIP_MAX)
    expect(t).toBe('Първо изречение е тук.')
  })
  it('is empty for nothing', () => {
    expect(cleanSalesTip(null)).toBe('')
  })
})
