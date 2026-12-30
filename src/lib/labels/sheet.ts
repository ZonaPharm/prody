/**
 * A4 sheets of pre-cut labels: the layout (how many across and down, their size and
 * the margins, in mm) and how a list of labels fills the pages. The sheet is printed
 * at 100 % with no browser margins, so mm on screen are mm on paper.
 */

export type SheetLayout = {
  cols: number
  rows: number
  /** Label size, mm. */
  width: number
  height: number
  /** Page margins to the first label, mm. */
  top: number
  left: number
  /** Gaps between labels, mm. */
  gapX: number
  gapY: number
  /** The whole print moved right / down, mm (negative: left / up), for a printer that prints off. */
  offsetX: number
  offsetY: number
}

export const A4 = { width: 210, height: 297 }

const sheet = (cols: number, rows: number, width: number, height: number, top: number, left = 0, gapX = 0): SheetLayout =>
  ({ cols, rows, width, height, top, left, gapX, gapY: 0, offsetX: 0, offsetY: 0 })

/**
 * The A4 sheets sold by Office1 (made by HERMA), all the sizes printed on the box, by
 * how many labels a sheet has.
 * - The sheets as wide as A4 (210 mm) start at the left edge and are centred from top to bottom.
 * - 63.5 × 38.1 mm („обло“: rounded corners) is the only one with a gap between the columns. 2 mm, and 8 mm at the left,
 *   are from the test print on the real paper (30.12.2026); the maker's standard is 2.5 and 7.25.
 * - 65 a sheet is the paper as measured on 27.11.2026: labels side by side every 38 mm, the
 *   first 8 mm from the left edge, not the 2.5 mm gap of Avery L7651. 44 a sheet starts the same.
 * An id is stored with the products (label_options.sheet), so it never changes.
 */
export const SHEET_PRESETS: { id: string; name: string; layout: SheetLayout }[] = [
  { id: '1x1', name: '1 на лист (210 × 297 мм)', layout: sheet(1, 1, 210, 297, 0) },
  { id: '1x2', name: '2 на лист (210 × 148 мм)', layout: sheet(1, 2, 210, 148, 0.5) },
  { id: '2x2', name: '4 на лист (105 × 148 мм)', layout: sheet(2, 2, 105, 148, 0.5) },
  { id: '2x4', name: '8 на лист (105 × 74 мм)', layout: sheet(2, 4, 105, 74, 0.5) },
  { id: '3x5', name: '15 на лист (70 × 50,8 мм)', layout: sheet(3, 5, 70, 50.8, 21.5) },
  { id: '3x7', name: '21 на лист (63,5 × 38,1 мм, обло)', layout: sheet(3, 7, 63.5, 38.1, 15.15, 8, 2) },
  { id: '3x7-70', name: '21 на лист (70 × 42,3 мм)', layout: sheet(3, 7, 70, 42.3, 0.45) },
  { id: '3x8', name: '24 на лист (70 × 37 мм)', layout: sheet(3, 8, 70, 37, 0.5) },
  { id: '4x10', name: '40 на лист (52,5 × 29,7 мм)', layout: sheet(4, 10, 52.5, 29.7, 0) },
  { id: '4x11', name: '44 на лист (48,3 × 25,4 мм)', layout: sheet(4, 11, 48.3, 25.4, 8.8, 8) },
  { id: '5x13', name: '65 на лист (38 × 21,2 мм)', layout: sheet(5, 13, 38, 21.2, 10.7, 8) },
]

/** Built-in numbers corrected on 30.12.2026: a browser that remembers them gets the new ones. */
const REPLACED: Record<string, SheetLayout[]> = {
  '3x7': [sheet(3, 7, 63.5, 38.1, 15.15, 8), sheet(3, 7, 63.5, 38.1, 15.15, 7.25, 2.5)],
  '4x11': [sheet(4, 11, 48.5, 25.4, 8.8, 8)],
}

/**
 * The numbers a browser remembers for a built-in sheet, made whole. Numbers that are just
 * the old built-in ones become the current ones (the printer's offsets stay); numbers set
 * by hand are kept. Null for a sheet that does not exist.
 */
export function rememberedLayout(id: string, stored: Partial<SheetLayout>): SheetLayout | null {
  const preset = SHEET_PRESETS.find(p => p.id === id)
  if (!preset) return null
  const l = { ...preset.layout, ...stored }
  const keys = ['cols', 'rows', 'width', 'height', 'top', 'left', 'gapX', 'gapY'] as const
  if (REPLACED[id]?.some(old => keys.every(k => l[k] === old[k]))) return { ...preset.layout, offsetX: l.offsetX, offsetY: l.offsetY }
  return l
}

/** 24 a sheet, the one the stores use most. */
export const DEFAULT_PRESET = SHEET_PRESETS.find(p => p.id === '3x8')!
export const DEFAULT_LAYOUT: SheetLayout = DEFAULT_PRESET.layout

export function perSheet(l: SheetLayout): number {
  return Math.max(1, Math.floor(l.cols) * Math.floor(l.rows))
}

/** What is wrong with a layout (it must fit on A4), or null. */
export function layoutError(l: SheetLayout): string | null {
  const nums = [l.cols, l.rows, l.width, l.height, l.top, l.left, l.gapX, l.gapY]
  if (nums.some(n => !Number.isFinite(n) || n < 0)) return 'Числата трябва да са 0 или повече'
  const offsets = [l.offsetX ?? 0, l.offsetY ?? 0]
  if (offsets.some(n => !Number.isFinite(n) || Math.abs(n) > 20)) return 'Отместването е от −20 до 20 мм'
  if (!Number.isInteger(l.cols) || !Number.isInteger(l.rows) || l.cols < 1 || l.rows < 1) return 'Колоните и редовете са цели числа от 1 нагоре'
  if (l.width < 15 || l.height < 10) return 'Етикетът е по-малък от 15 × 10 мм'
  const w = l.left + l.cols * l.width + (l.cols - 1) * l.gapX
  const h = l.top + l.rows * l.height + (l.rows - 1) * l.gapY
  if (w > A4.width + 0.01) return `Етикетите излизат извън листа: ${round(w)} мм на ширина, а A4 е ${A4.width} мм`
  if (h > A4.height + 0.01) return `Етикетите излизат извън листа: ${round(h)} мм на височина, а A4 е ${A4.height} мм`
  return null
}

const r2 = (n: number) => Math.round(n * 100) / 100

/** One axis of correctSpread: n labels of `size` from `start`, `gap` between them. */
function spreadAxis(n: number, size: number, gap: number, start: number, out: number) {
  if (n < 2 || !Number.isFinite(out) || out === 0) return { size, gap, start }
  // The outer labels are (n - 1) / 2 steps from the middle, so each step is off by this.
  let newGap = gap - (2 * out) / (n - 1)
  let newSize = size
  if (newGap < 0) {
    newSize = size + newGap
    newGap = 0
  }
  const middle = start + (n * size + (n - 1) * gap) / 2
  const newStart = middle - (n * newSize + (n - 1) * newGap) / 2
  return { size: r2(newSize), gap: r2(newGap), start: r2(newStart) }
}

/**
 * The fix for a print where the middle of the sheet lands on the labels but the
 * outer ones drift: `outX` mm outward on the leftmost and rightmost columns
 * (negative: inward), `outY` the same on the top and bottom rows. The step between
 * the labels changes and the middle stays where it is: the gap changes first, and
 * the label gets narrower only when there is no gap left. Check the result with
 * layoutError: a big fix can push the labels off the sheet.
 */
export function correctSpread(l: SheetLayout, outX: number, outY: number): SheetLayout {
  const x = spreadAxis(l.cols, l.width, l.gapX, l.left, outX)
  const y = spreadAxis(l.rows, l.height, l.gapY, l.top, outY)
  return { ...l, width: x.size, gapX: x.gap, left: x.start, height: y.size, gapY: y.gap, top: y.start }
}

function round(n: number): string {
  return String(Math.round(n * 10) / 10).replace('.', ',')
}

/**
 * The labels laid out on pages: each page is a list of cells, null for a cell left
 * empty. `start` (1-based) skips the cells already used on the first sheet.
 */
export function paginate<T>(labels: T[], layout: SheetLayout, start = 1): (T | null)[][] {
  const n = perSheet(layout)
  const skip = Math.min(Math.max(1, Math.floor(start)), n) - 1
  const cells: (T | null)[] = [...Array<null>(skip).fill(null), ...labels]
  const pages: (T | null)[][] = []
  for (let i = 0; i < cells.length; i += n) {
    const page = cells.slice(i, i + n)
    while (page.length < n) page.push(null)
    pages.push(page)
  }
  return pages
}

/** Product text for a small label: HTML tags and entities out, spaces folded. */
export function plainText(html: string | null | undefined): string {
  if (!html) return ''
  return html
    .replace(/<(br|\/p|\/li|\/div)\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 1 pt in mm. */
const PT = 25.4 / 72
export const LINE_HEIGHT = 1.15

export type LabelMetrics = {
  /** Inner margin, mm. */
  pad: number
  gap: number
  namePt: number
  descPt: number
  /** How many lines of description fit; the rest is cut. */
  descLines: number
  /** Height of the bars, mm (0 without a barcode). */
  barH: number
  /** Size of the digits under the bars; 0 on small labels, where they are left out. */
  codePt: number
  pricePt: number
}

/**
 * Sizes on a label of width × height mm, scaled from a 70 × 37 mm label, with a
 * floor so the smallest labels stay readable. Two lines are kept for the name; the
 * description gets whatever height is left.
 */
export function labelMetrics(width: number, height: number, hasCode: boolean): LabelMetrics {
  const k = Math.max(0.5, Math.min(1.4, Math.min(width / 70, height / 37)))
  const pad = Math.max(1, 1.8 * k)
  const gap = Math.max(0.6, 0.5 * k)
  const namePt = Math.max(6, 9 * k)
  const descPt = Math.max(5, 6.5 * k)
  const pricePt = Math.max(7, 11 * k)
  const codePt = hasCode && height >= 25 ? Math.max(5, 6 * k) : 0
  const barH = hasCode ? Math.max(4, Math.min(10, 7 * k)) : 0
  const used =
    2 * pad +
    2 * namePt * PT * LINE_HEIGHT +
    (hasCode ? barH + (codePt ? 0.3 + codePt * PT * 1.1 : 0) : 0) +
    gap + pricePt * PT
  const descLines = Math.max(0, Math.floor((height - used - gap) / (descPt * PT * LINE_HEIGHT)))
  return { pad, gap, namePt, descPt, descLines, barH, codePt, pricePt }
}
