import { describe, it, expect } from 'vitest'
import { htmlToText, productInfoSections } from './info'

describe('htmlToText', () => {
  it('leaves plain text as it is, trimmed', () => {
    expect(htmlToText('  Крем за ръце.\nЗа суха кожа.  ')).toBe('Крем за ръце.\nЗа суха кожа.')
  })

  it('is empty for nothing', () => {
    expect(htmlToText(null)).toBe('')
    expect(htmlToText(undefined)).toBe('')
    expect(htmlToText('   ')).toBe('')
    expect(htmlToText('<p></p>')).toBe('')
  })

  it('turns paragraphs, line breaks and lists into lines', () => {
    const html = '<p>Първи ред</p><p>Втори<br/>ред</p><ul><li>едно</li><li>две</li></ul>'
    expect(htmlToText(html)).toBe('Първи ред\nВтори\nред\n\n• едно\n• две')
  })

  it('drops tags, scripts and styles, and decodes entities', () => {
    const html = '<style>p{color:red}</style><script>alert(1)</script><strong>Витамин&nbsp;C</strong> &amp; цинк &#8211; 30&nbsp;бр. &bdquo;Арома&ldquo; &#x41;'
    expect(htmlToText(html)).toBe('Витамин C & цинк – 30 бр. „Арома“ A')
  })

  it('keeps an unknown entity as written', () => {
    expect(htmlToText('a &foo; b')).toBe('a &foo; b')
  })

  it('never leaves more than one empty line', () => {
    expect(htmlToText('a<br><br><br><br>b')).toBe('a\n\nb')
  })
})

describe('productInfoSections', () => {
  it('is empty when nothing is filled in', () => {
    expect(productInfoSections({})).toEqual([])
    expect(productInfoSections({ description: '  ', wp_description: '<p> </p>' })).toEqual([])
  })

  it('shows the catalogue description', () => {
    expect(productInfoSections({ description: 'Крем за ръце' })).toEqual([
      { title: 'Описание', text: 'Крем за ръце' },
    ])
  })

  it('falls back to the shop short, then long description', () => {
    expect(productInfoSections({ wp_short_description: '<p>Кратко</p>' })).toEqual([
      { title: 'Описание', text: 'Кратко' },
    ])
    expect(productInfoSections({ wp_description: '<p>Дълго</p>' })).toEqual([
      { title: 'Описание', text: 'Дълго' },
    ])
  })

  it('adds the shop long description only when it says more', () => {
    expect(productInfoSections({ description: 'Крем', wp_description: '<p>Крем</p>' })).toEqual([
      { title: 'Описание', text: 'Крем' },
    ])
    expect(productInfoSections({ description: 'Крем', wp_description: 'Подробно за крема' })).toEqual([
      { title: 'Описание', text: 'Крем' },
      { title: 'Повече за продукта', text: 'Подробно за крема' },
    ])
  })

  it('adds usage (with its own title), ingredients and warnings in that order', () => {
    const s = productInfoSections({
      description: 'Капки',
      wp_warnings: 'Да не се поглъща',
      wp_ingredients: 'Вода, сол',
      wp_usage: '2 пъти дневно',
      wp_usage_tab_title: 'Дозировка',
    })
    expect(s.map(x => x.title)).toEqual(['Описание', 'Дозировка', 'Състав', 'Предупреждения'])
  })

  it('names the usage „Начин на употреба“ without a title of its own', () => {
    expect(productInfoSections({ wp_usage: 'Сутрин' })).toEqual([
      { title: 'Начин на употреба', text: 'Сутрин' },
    ])
  })
})
