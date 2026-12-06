/**
 * What a product still needs before „Изпрати към сайта“ can work. It mirrors
 * the check in /api/products/[id]/push-to-wp: only the shop title is required
 * there, the other website fields are sent when filled.
 */
export type SiteFields = { wp_title?: string | null }

export function siteMissing(p: SiteFields): string[] {
  const missing: string[] = []
  if (!p.wp_title?.trim()) missing.push('заглавие за сайта')
  return missing
}

/** "заглавие за сайта" / "А и Б" / "А, Б и В". */
export function listBg(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} и ${items[items.length - 1]}`
}
