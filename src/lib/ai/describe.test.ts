import { describe, expect, it } from 'vitest'
import {
  cleanSetting, describeMessages, effectiveRules, findSections, pageForPrompt, parseProposal, shortenMessage, tooLongForLabel,
  withPageSections,
  type DescribeInput,
} from './describe'
import type { PageInfo } from '@/lib/assistant/web'

const empty = { description: '', wpDescription: '', usage: '', ingredients: '', warnings: '' }
const page: PageInfo = {
  url: 'https://shop.example/krem',
  title: 'Нощен крем 50 мл',
  description: 'Подхранва кожата през нощта.',
  product: { name: 'Нощен крем', brand: 'Арома', description: 'Крем с масло от шипка.' },
  images: [],
  text: 'Нощен крем. Състав: Aqua, Rosa Canina Oil. Начин на употреба: вечер.',
  truncated: false,
}
const base: DescribeInput = { name: 'Нощен крем', current: empty, page, rules: '', examples: '', labelMax: 120 }

const text = (m: ReturnType<typeof describeMessages>[number]) => (typeof m.content === 'string' ? m.content : '')

describe('describeMessages', () => {
  it('puts the rules, the examples and the label limit in the instructions', () => {
    const [sys] = describeMessages({ ...base, rules: 'Без превъзходни степени.', examples: 'Пример: Крем за лице.' })
    expect(sys.role).toBe('system')
    expect(text(sys)).toContain('Без превъзходни степени.')
    expect(text(sys)).toContain('Пример: Крем за лице.')
    expect(text(sys)).toContain('най-много 120 знака')
  })

  it('without a label limit asks for a short description, and leaves out empty rules', () => {
    const [sys] = describeMessages({ ...base, labelMax: null })
    expect(text(sys)).not.toContain('знака с интервалите')
    expect(text(sys)).toContain('до около 300 знака')
    expect(text(sys)).not.toContain('Правила от аптеката')
    expect(text(sys)).not.toContain('Примерни описания')
  })

  it('gives the page and the product as data, apart from the instructions', () => {
    const [sys, user] = describeMessages({ ...base, current: { ...empty, description: 'Стар текст', usage: 'Вечер.' } })
    expect(text(sys)).not.toContain('Rosa Canina')
    expect(text(user)).toContain('<източник>')
    expect(text(user)).toContain('Rosa Canina')
    expect(text(user)).toContain('Сегашно описание: Стар текст')
    expect(text(user)).toContain('Сегашен начин на употреба: Вечер.')
    expect(text(user)).not.toContain('Сегашен състав')
  })

  it('says there is no page when the link is missing or did not open', () => {
    const [, user] = describeMessages({ ...base, page: null })
    expect(text(user)).not.toContain('<източник>')
    expect(text(user)).toContain('Няма страница на източника')
  })
})

describe('pageForPrompt', () => {
  it('has the title, the product data and the text, and marks a cut page', () => {
    const t = pageForPrompt({ ...page, text: 'а'.repeat(10000) })
    expect(t).toContain('Заглавие: Нощен крем 50 мл')
    expect(t).toContain('Марка: Арома')
    expect(t).toContain('Крем с масло от шипка.')
    expect(t.endsWith('[…]')).toBe(true)
    expect(t.length).toBeLessThan(9500)
  })
})

describe('parseProposal', () => {
  it('reads the JSON, also in a ```json block, and leaves out empty fields', () => {
    expect(parseProposal('```json\n{"description":" Крем. ","usage":"","warnings":"Само външно."}\n```'))
      .toEqual({ description: 'Крем.', warnings: 'Само външно.' })
  })

  it('takes a list as lines, drops HTML tags and unknown keys', () => {
    expect(parseProposal('{"ingredients":["Aqua","Glycerin"],"wpDescription":"<p>Абзац</p>","x":"y"}'))
      .toEqual({ ingredients: 'Aqua\nGlycerin', wpDescription: 'Абзац' })
  })

  it('cuts a field that is far too long', () => {
    expect(parseProposal(JSON.stringify({ description: 'а'.repeat(5000) })).description).toHaveLength(2000)
  })

  it('says so when the answer is not JSON or has nothing', () => {
    expect(() => parseProposal('Ето описанието: крем.')).toThrow(/нужния вид/)
    expect(() => parseProposal('{"description":""}')).toThrow(/не намери/)
    expect(() => parseProposal('[1,2]')).toThrow()
  })
})

describe('tooLongForLabel', () => {
  it('lets a little over through, not much', () => {
    expect(tooLongForLabel({ description: 'а'.repeat(110) }, 100)).toBe(false)
    expect(tooLongForLabel({ description: 'а'.repeat(111) }, 100)).toBe(true)
    expect(tooLongForLabel({ description: 'а'.repeat(500) }, null)).toBe(false)
    expect(tooLongForLabel({}, 100)).toBe(false)
  })
})

describe('shortenMessage', () => {
  it('names the length and the limit', () => {
    expect(shortenMessage(180, 120)).toMatchObject({ role: 'user' })
    expect(String(shortenMessage(180, 120).content)).toContain('180')
  })
})

describe('settings', () => {
  it('cleans what is saved', () => {
    expect(cleanSetting('  а\r\nб  ', 10)).toBe('а\nб')
    expect(cleanSetting('абвгд', 3)).toBe('абв')
    expect(cleanSetting(5, 3)).toBe('')
  })
  it('uses the shared rules, else the person’s old ones', () => {
    expect(effectiveRules('Общи', 'Мои')).toBe('Общи')
    expect(effectiveRules(' ', 'Мои')).toBe('Мои')
    expect(effectiveRules('', null)).toBe('')
  })
})

describe('findSections', () => {
  it('finds usage and ingredients under their headings, up to the next heading', () => {
    const text = [
      'Описание', 'Богат дневен крем за зряла кожа.',
      'Начин на употреба', 'Нанесете сутрин като последна стъпка.', 'Подходящ под грим.',
      'Пълен състав (INCI)', 'AQUA, GLYCERIN, SQUALANE.',
      'Отзиви', '5 звезди',
    ].join('\n')
    expect(findSections(text)).toEqual({
      usage: 'Нанесете сутрин като последна стъпка.\nПодходящ под грим.',
      ingredients: 'AQUA, GLYCERIN, SQUALANE.',
    })
  })

  it('reads a heading with the text on the same line, and the other names', () => {
    const text = 'Състав: Aqua, Glycerin, Tocopherol.\nПротивопоказания\nНе се препоръчва при бременност.\nДозировка: по 1 таблетка дневно.'
    expect(findSections(text)).toEqual({
      ingredients: 'Aqua, Glycerin, Tocopherol.',
      warnings: 'Не се препоръчва при бременност.',
      usage: 'по 1 таблетка дневно.',
    })
  })

  it('skips a menu word with nothing under it and a sentence that only starts with the word', () => {
    expect(findSections('Употреба\nСъстав\nОписание\nКрем.')).toEqual({})
    expect(findSections('Употребата на този крем прави кожата мека и гладка за целия ден.')).toEqual({})
  })
})

describe('withPageSections', () => {
  it('fills only what the model left out', () => {
    expect(withPageSections({ description: 'Крем.', usage: 'Вечер.' }, { usage: 'Сутрин.', ingredients: 'Aqua' }))
      .toEqual({ description: 'Крем.', usage: 'Вечер.', ingredients: 'Aqua' })
  })
})

describe('describeMessages with page sections', () => {
  it('gives the found sections apart and asks to fill them', () => {
    const [sys, user] = describeMessages({ ...base, sections: { ingredients: 'AQUA, GLYCERIN' } })
    expect(text(sys)).toContain('задължително ги попълни')
    expect(text(user)).toContain('<раздели от страницата>')
    expect(text(user)).toContain('Състав:\nAQUA, GLYCERIN')
  })
})

describe('findSections joins a list broken by the layout', () => {
  it('keeps INCI on one line', () => {
    expect(findSections('Състав\nAQUA, SODIUM LAURETH SULFATE, COCAMIDOPROPYL\n\nBETAINE, PARFUM,\n\nCITRIC ACID\nОтзиви').ingredients)
      .toBe('AQUA, SODIUM LAURETH SULFATE, COCAMIDOPROPYL BETAINE, PARFUM, CITRIC ACID')
  })
  it('keeps the lines of a usage text', () => {
    expect(findSections('Начин на употреба\nВъзрастни: по 1 таблетка.\n\nДеца: по половин.').usage)
      .toBe('Възрастни: по 1 таблетка.\n\nДеца: по половин.')
  })
})
