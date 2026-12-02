/**
 * What a seller sees behind the „i“ on a product picture (till, Заявки):
 * the description and, when the shop texts are filled in, how to use it,
 * what is in it and the warnings. Text only: the shop fields can hold HTML
 * from WooCommerce, which is turned into plain lines here and never rendered
 * as HTML.
 */

export type ProductInfoRow = {
  description?: string | null
  wp_short_description?: string | null
  wp_description?: string | null
  wp_usage?: string | null
  wp_usage_tab_title?: string | null
  wp_ingredients?: string | null
  wp_warnings?: string | null
}

export type ProductInfoSection = { title: string; text: string }

/** The product columns the info reads; the shop ones may not exist on an old database. */
export const PRODUCT_INFO_COLUMNS =
  'id, name, price, description, wp_short_description, wp_description, wp_usage, wp_usage_tab_title, wp_ingredients, wp_warnings'
export const PRODUCT_INFO_COLUMNS_BASIC = 'id, name, price, description'

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', deg: '°', middot: '·',
}

/** HTML (or plain text) to plain text with line breaks where the blocks were. */
export function htmlToText(input: string | null | undefined): string {
  if (!input) return ''
  let s = String(input)
  // Scripts and styles carry no reading text.
  s = s.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '')
  // List items become bullet lines; block ends and <br> become line breaks.
  s = s.replace(/<li[^>]*>/gi, '\n• ')
  s = s.replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/(p|div|ul|ol|h[1-6]|tr|table|section|blockquote)>/gi, '\n')
  s = s.replace(/<[^>]+>/g, '')
  s = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m
    }
    return ENTITIES[code.toLowerCase()] ?? m
  })
  return s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t ]+/g, ' ').trim())
    .join('\n')
    // At most one empty line between paragraphs.
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * The sections, in reading order, empty ones left out. The description is the
 * catalogue's own; without it the shop's short (then long) description stands
 * in. The shop's long description is shown as well only when it says more than
 * what is already there.
 */
export function productInfoSections(row: ProductInfoRow): ProductInfoSection[] {
  const own = htmlToText(row.description)
  const short = htmlToText(row.wp_short_description)
  const long = htmlToText(row.wp_description)

  const sections: ProductInfoSection[] = []
  const main = own || short || long
  if (main) sections.push({ title: 'Описание', text: main })
  if (long && long !== main && !main.includes(long)) {
    sections.push({ title: 'Повече за продукта', text: long })
  }

  const usage = htmlToText(row.wp_usage)
  if (usage) sections.push({ title: htmlToText(row.wp_usage_tab_title) || 'Начин на употреба', text: usage })
  const ingredients = htmlToText(row.wp_ingredients)
  if (ingredients) sections.push({ title: 'Състав', text: ingredients })
  const warnings = htmlToText(row.wp_warnings)
  if (warnings) sections.push({ title: 'Предупреждения', text: warnings })

  return sections
}
