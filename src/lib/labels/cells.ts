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

/** Average width of a character of Arial, in em: a little over the real ~0.5, to be safe. */
const CHAR_EM = 0.55

/** How many lines `text` takes at `perLine` characters a line, wrapping at spaces. */
export function wrapLines(text: string, perLine: number): number {
  const per = Math.max(1, Math.floor(perLine))
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return 0
  let lines = 1
  let used = 0
  for (const w of words) {
    let len = w.length
    const need = used === 0 ? len : used + 1 + len
    if (need <= per) {
      used = need
      continue
    }
    if (used > 0) {
      lines++
      used = 0
    }
    // A word longer than a line is broken (CSS overflow-wrap: anywhere).
    while (len > per) {
      lines++
      len -= per
    }
    used = len
  }
  return lines
}

export type PriceStickerFit = {
  /** Inner margin, mm. */
  pad: number
  /** Space between the name and the price, mm. */
  gap: number
  namePt: number
  pricePt: number
}

export const NAME_LINE_HEIGHT = 1.12

/**
 * Sizes on a price-only sticker of width × height mm: the whole name of the product on
 * top, on as many lines as it needs, and the price under it. The price is as big as fits
 * on one line (at most 22 pt and 40 % of the height, at least 7 pt); the name takes the
 * height left, at most 7 pt and at least 4 pt, so a long name gets smaller, not cut.
 */
export function priceStickerFit(name: string, priceText: string, width: number, height: number): PriceStickerFit {
  const pad = Math.max(0.8, Math.min(1.5, width * 0.05))
  const gap = 0.8
  const innerW = width - 2 * pad
  const fitW = innerW / (Math.max(1, priceText.length) * 0.6) / PT
  const pricePt = Math.round(Math.max(7, Math.min(22, fitW, (height * 0.4) / PT)) * 10) / 10
  const nameH = height - 2 * pad - pricePt * PT - gap
  let namePt = 4
  for (let pt = 7; pt >= 4; pt -= 0.25) {
    const lines = wrapLines(name, innerW / (pt * PT * CHAR_EM))
    if (lines * pt * PT * NAME_LINE_HEIGHT <= nameH) {
      namePt = pt
      break
    }
  }
  return { pad, gap, namePt, pricePt }
}
