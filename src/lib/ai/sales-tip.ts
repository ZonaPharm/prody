/**
 * „Напиши с AI“ for „Как да го предложите“: one or two short sentences a seller can
 * say to a customer, from the product's own texts. Only a proposal; a person puts
 * it in and saves the product. Pure logic, no network.
 */
import type { ChatMessage } from '@/lib/assistant/deepseek'

export const SALES_TIP_MAX = 300

export type SalesTipInput = {
  name: string
  description?: string
  usage?: string
  ingredients?: string
  warnings?: string
}

const clip = (s: string | undefined, max: number) => (s || '').replace(/\s+/g, ' ').trim().slice(0, max)

export function salesTipMessages(p: SalesTipInput): ChatMessage[] {
  const parts = [
    `Продукт: ${clip(p.name, 300)}`,
    p.description && `Описание: ${clip(p.description, 3000)}`,
    p.usage && `Начин на употреба: ${clip(p.usage, 1500)}`,
    p.ingredients && `Състав: ${clip(p.ingredients, 1500)}`,
    p.warnings && `Предупреждения: ${clip(p.warnings, 800)}`,
  ].filter(Boolean)
  return [
    {
      role: 'system',
      content: [
        'Пишеш кратък съвет за продавач в аптека/дрогерия: как да предложи продукта на клиент.',
        'Отговори само с 1–2 изречения на български, общо до 220 знака, без кавички, без списъци и без емоджи.',
        'Кажи на кого и кога да го предложи (при какъв повод или с какво друго върви) и едно ясно предимство.',
        'Не обещавай лечение и не измисляй свойства, които ги няма в текста. Без натиск и без превъзходни степени.',
        'Пиши на „Вие“ към продавача, напр. „Предложете го на…“.',
      ].join(' '),
    },
    { role: 'user', content: parts.join('\n') },
  ]
}

/** The model's answer as the tip: plain, one paragraph, within the limit. */
export function cleanSalesTip(text: string | null | undefined): string {
  let t = (text || '').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim()
  t = t.replace(/^["„“'«»]+|["„“'«»]+$/g, '').trim()
  if (t.length > SALES_TIP_MAX) {
    const cut = t.slice(0, SALES_TIP_MAX)
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
    t = end >= 15 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).trim()}…`
  }
  return t
}
