/**
 * How labels fill the cells of a sheet. A full label takes a whole cell; a price-only
 * sticker ("Само цена", for products with a factory barcode) is small, so PRICE_PER_CELL
 * of them share one cell side by side and are cut apart along the dashed line.
 */

export const PRICE_PER_CELL = 2

export type Cell<T> =
  | { kind: 'full'; label: T }
  /** Always PRICE_PER_CELL places, null for an empty one. */
  | { kind: 'price'; labels: (T | null)[] }

/**
 * The labels in their order, turned into cells. Price stickers next to each other share
 * cells, also across products (the cut line separates them); a full label in between
 * starts a new cell, and the half left over stays empty.
 */
export function toCells<T>(items: { label: T; priceOnly: boolean }[], perCell = PRICE_PER_CELL): Cell<T>[] {
  const per = Math.max(1, Math.floor(perCell))
  const out: Cell<T>[] = []
  let open: (T | null)[] | null = null
  const close = () => {
    if (!open) return
    while (open.length < per) open.push(null)
    out.push({ kind: 'price', labels: open })
    open = null
  }
  for (const it of items) {
    if (!it.priceOnly) {
      close()
      out.push({ kind: 'full', label: it.label })
      continue
    }
    if (!open) open = []
    open.push(it.label)
    if (open.length === per) close()
  }
  close()
  return out
}

/** "3 етикета и 10 стикера с цена" for the count line, the empty part left out. */
export function countText(full: number, price: number): string {
  const parts: string[] = []
  if (full > 0 || price === 0) parts.push(`${full} ${full === 1 ? 'етикет' : 'етикета'}`)
  if (price > 0) parts.push(`${price} ${price === 1 ? 'стикер' : 'стикера'} с цена`)
  return parts.join(' и ')
}

/** 1 pt in mm. */
const PT = 25.4 / 72

/**
 * Size of the price on a price-only sticker of width × height mm: as big as fits on one
 * line with a margin, at most 22 pt, at least 7 pt. Arial bold digits are about 0.56 em
 * wide; the comma and the space narrower, the € a little wider, so 0.6 em a character
 * keeps a safe margin.
 */
export function pricePt(text: string, width: number, height: number): number {
  const pad = Math.max(0.8, Math.min(1.5, width * 0.05))
  const fitW = (width - 2 * pad) / (Math.max(1, text.length) * 0.6) / PT
  // Leave room for the small name line under the price.
  const fitH = (height - 2 * pad - 2.5) / PT
  return Math.round(Math.max(7, Math.min(22, fitW, fitH)) * 10) / 10
}
