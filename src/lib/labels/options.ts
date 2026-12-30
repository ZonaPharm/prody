import { SHEET_PRESETS, type SheetLayout } from '@/lib/labels/sheet'

/**
 * A product's label settings (products.label_options, migration
 * 20261202_product_label_options), set in the product's „Етикет“ tab. Everything is
 * optional in the database; a missing key means the default, so {} prints the label
 * exactly as before the settings existed.
 */
export type LabelOptions = {
  /** The sheet the label is made for (a SHEET_PRESETS id), or null: any sheet. */
  sheet: SheetId | null
  name: boolean
  description: boolean
  barcode: boolean
  price: boolean
  /** Also print these shop texts under the description (none by default). */
  usage: boolean
  ingredients: boolean
  warnings: boolean
  /** "Само цена" sticker: the name above the price (true) or the price alone. */
  priceName: boolean
  /** A short extra line at the bottom, e.g. "Само за външна употреба". */
  extra: string
  /** Degrees, clockwise. */
  rotate: Rotation
  /** -1 smaller, 0 normal, 1 bigger. */
  textSize: TextSize
  /** How many lines the name may take on a full label. */
  nameLines: 1 | 2 | 3
  /** Font size in pt of the name, the description (and the extra line) and the price; null = automatic. */
  namePt: number | null
  descPt: number | null
  pricePt: number | null
  nameBold: boolean
  descBold: boolean
  priceBold: boolean
  /** Text alignment across the label. */
  align: Align
  /** mm the name is moved down (negative: up), from where it sits by default. */
  nameShift: number
  /** mm more (negative: less) between the name and the description, and above the price. */
  nameGap: number
  priceGap: number
  /** Print the product's importer (products.importer) as „Вносител: …“, and where. */
  importer: boolean
  importerPos: ImporterPos
}

/** Where the importer line goes on a full label. */
export const IMPORTER_POSITIONS = ['top', 'afterName', 'beforeCode', 'bottom'] as const
export type ImporterPos = (typeof IMPORTER_POSITIONS)[number]
export const IMPORTER_POS_LABEL: Record<ImporterPos, string> = {
  top: 'Над заглавието',
  afterName: 'Под заглавието',
  beforeCode: 'Над баркода',
  bottom: 'Най-долу',
}
/** Longest importer saved (the database checks it too). */
export const IMPORTER_MAX = 150

/** The importers typed on products, each once (as most often written), the most used first. */
export function importerSuggestions(rows: { importer: string | null }[], max = 200): string[] {
  const seen = new Map<string, { n: number; forms: Map<string, number> }>()
  for (const r of rows) {
    const v = (r.importer ?? '').replace(/\s+/g, ' ').trim()
    if (!v) continue
    const key = v.toLocaleLowerCase('bg')
    const e = seen.get(key) ?? { n: 0, forms: new Map() }
    e.n++
    e.forms.set(v, (e.forms.get(v) ?? 0) + 1)
    seen.set(key, e)
  }
  return [...seen.values()]
    .map(e => ({ n: e.n, v: [...e.forms.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'bg'))[0][0] }))
    .sort((a, b) => b.n - a.n || a.v.localeCompare(b.v, 'bg'))
    .slice(0, max)
    .map(e => e.v)
}

/** The line printed for the importer: „Вносител: …“, or '' when there is none. */
export function importerLine(importer: string | null | undefined): string {
  const v = (importer ?? '').replace(/\s+/g, ' ').trim().replace(/^вносител\s*:?\s*/iu, '')
  return v ? `Вносител: ${v}` : ''
}

export const ALIGNS = ['left', 'center', 'right'] as const
export type Align = (typeof ALIGNS)[number]
export const ALIGN_LABEL: Record<Align, string> = { left: 'Вляво', center: 'В центъра', right: 'Вдясно' }

/** Font sizes on offer, pt. */
export const PT_SIZES = [4, 5, 5.5, 6, 6.5, 7, 7.5, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28] as const

/** The mm moves: steps of 0.5 mm within these limits. */
export const SHIFT_STEP = 0.5
export const NAME_SHIFT = { min: -3, max: 6 } as const
export const GAP_RANGE = { min: -2, max: 6 } as const

export const SHEET_IDS = SHEET_PRESETS.map(p => p.id)
export type SheetId = string
export const ROTATIONS = [0, 90, 270] as const
export type Rotation = (typeof ROTATIONS)[number]
export const TEXT_SIZES = [-1, 0, 1] as const
export type TextSize = (typeof TEXT_SIZES)[number]

export const EXTRA_MAX = 80

export const DEFAULT_LABEL_OPTIONS: LabelOptions = {
  sheet: null,
  name: true,
  description: true,
  barcode: true,
  price: true,
  usage: false,
  ingredients: false,
  warnings: false,
  priceName: true,
  extra: '',
  rotate: 0,
  textSize: 0,
  nameLines: 2,
  namePt: null,
  descPt: null,
  pricePt: null,
  nameBold: true,
  descBold: false,
  priceBold: true,
  align: 'center',
  nameShift: 0,
  nameGap: 0,
  priceGap: 0,
  importer: false,
  importerPos: 'beforeCode',
}

/**
 * The „Етикет“ tab shows the main choices first (QA 05.12: it was dense):
 * the size, what is on the label and the lines of the name. All else is under
 * „Още настройки“; this is how many of those differ from the defaults, so the
 * section can say so and open by itself when something there is set.
 */
export const MAIN_LABEL_KEYS: (keyof LabelOptions)[] = ['sheet', 'name', 'description', 'barcode', 'price', 'priceName', 'nameLines']

export function moreSettingsChanged(o: LabelOptions): number {
  return (Object.keys(DEFAULT_LABEL_OPTIONS) as (keyof LabelOptions)[])
    .filter(k => !MAIN_LABEL_KEYS.includes(k))
    // Where the importer goes counts only while the importer is on the label.
    .filter(k => k !== 'importerPos' || o.importer)
    .filter(k => o[k] !== DEFAULT_LABEL_OPTIONS[k]).length
}

/** Text size factor: smaller / normal / bigger. */
export function textScale(size: TextSize): number {
  return size < 0 ? 0.85 : size > 0 ? 1.15 : 1
}

export const ROTATION_LABEL: Record<Rotation, string> = {
  0: 'Направо',
  90: 'Завъртян 90° надясно',
  270: 'Завъртян 90° наляво',
}

export const TEXT_SIZE_LABEL: Record<TextSize, string> = {
  [-1]: 'По-малък',
  0: 'Нормален',
  1: 'По-голям',
} as Record<TextSize, string>

function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d
}

/** A font size on offer, else automatic. */
function ptOf(v: number): number | null {
  return (PT_SIZES as readonly number[]).includes(v) ? v : null
}

/** A move in mm: rounded to the step and kept within the limits; 0 when missing. */
function mmOf(v: number, r: { min: number; max: number }): number {
  if (!Number.isFinite(v)) return 0
  const x = Math.round(v / SHIFT_STEP) * SHIFT_STEP
  return Math.min(r.max, Math.max(r.min, x)) || 0
}

/** "7,5 pt" */
export function ptText(v: number): string {
  return `${String(Math.round(v * 10) / 10).replace('.', ',')} pt`
}

/** "+1,5 мм" / "−0,5 мм" / "0" */
export function mmText(v: number): string {
  if (!v) return '0'
  return `${v > 0 ? '+' : '−'}${String(Math.abs(v)).replace('.', ',')} мм`
}

/** The settings from the database (anything at all) with a default for every key that is missing or wrong. */
export function labelOptionsOf(raw: unknown): LabelOptions {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const d = DEFAULT_LABEL_OPTIONS
  const n = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
  const rotate = n(o.rotate)
  const textSize = n(o.textSize)
  const nameLines = n(o.nameLines)
  return {
    sheet: typeof o.sheet === 'string' && SHEET_IDS.includes(o.sheet) ? o.sheet : null,
    name: bool(o.name, d.name),
    description: bool(o.description, d.description),
    barcode: bool(o.barcode, d.barcode),
    price: bool(o.price, d.price),
    usage: bool(o.usage, d.usage),
    ingredients: bool(o.ingredients, d.ingredients),
    warnings: bool(o.warnings, d.warnings),
    priceName: bool(o.priceName, d.priceName),
    extra: typeof o.extra === 'string' ? o.extra.replace(/\s+/g, ' ').trim().slice(0, EXTRA_MAX) : '',
    rotate: (ROTATIONS as readonly number[]).includes(rotate) ? (rotate as Rotation) : 0,
    textSize: (TEXT_SIZES as readonly number[]).includes(textSize) ? (textSize as TextSize) : 0,
    nameLines: nameLines === 1 || nameLines === 2 || nameLines === 3 ? nameLines : d.nameLines,
    namePt: ptOf(n(o.namePt)),
    descPt: ptOf(n(o.descPt)),
    pricePt: ptOf(n(o.pricePt)),
    nameBold: bool(o.nameBold, d.nameBold),
    descBold: bool(o.descBold, d.descBold),
    priceBold: bool(o.priceBold, d.priceBold),
    align: (ALIGNS as readonly unknown[]).includes(o.align) ? (o.align as Align) : d.align,
    nameShift: mmOf(n(o.nameShift), NAME_SHIFT),
    nameGap: mmOf(n(o.nameGap), GAP_RANGE),
    priceGap: mmOf(n(o.priceGap), GAP_RANGE),
    importer: bool(o.importer, d.importer),
    importerPos: (IMPORTER_POSITIONS as readonly unknown[]).includes(o.importerPos) ? (o.importerPos as ImporterPos) : d.importerPos,
  }
}

/** What is saved: only what differs from the default, so an untouched product stays {}. */
export function labelOptionsToStore(o: LabelOptions): Record<string, unknown> {
  const clean = labelOptionsOf(o)
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(DEFAULT_LABEL_OPTIONS) as (keyof LabelOptions)[]) {
    if (clean[k] !== DEFAULT_LABEL_OPTIONS[k]) out[k] = clean[k]
  }
  return out
}

/** Shop texts that can go on the label under the description, in this order. */
export const LABEL_SECTIONS = [
  { key: 'usage', label: 'Начин на употреба', prefix: 'Употреба:' },
  { key: 'ingredients', label: 'Състав', prefix: 'Състав:' },
  { key: 'warnings', label: 'Предупреждения', prefix: 'Внимание:' },
] as const
export type LabelSection = (typeof LABEL_SECTIONS)[number]['key']

/** Any of the shop texts is set to print. */
export function hasSections(o: Pick<LabelOptions, LabelSection>): boolean {
  return LABEL_SECTIONS.some(s => o[s.key])
}

/**
 * The text under the name: the description (if on), then each chosen shop text with
 * its prefix ("Състав: …"), one flowing text so no line is wasted. Texts are plain.
 */
export function labelBodyText(t: { description: string } & Partial<Record<LabelSection, string>>, o: LabelOptions): string {
  const parts: string[] = []
  const one = (x: string | undefined) => (x ?? '').replace(/\s+/g, ' ').trim()
  if (o.description && one(t.description)) parts.push(one(t.description))
  for (const s of LABEL_SECTIONS) {
    const v = one(t[s.key])
    if (o[s.key] && v) parts.push(`${s.prefix} ${v}`)
  }
  return parts.join(' ')
}

export function presetOf(sheet: SheetId | null | undefined): { id: string; name: string; layout: SheetLayout } | null {
  return SHEET_PRESETS.find(p => p.id === sheet) ?? null
}

const countName = (name: string) => name.split(' (')[0]

/** "65 на лист" from "65 на лист (38 × 21,2 мм)"; the size stays when two sheets have as many labels (21). */
export function sheetShortName(sheet: SheetId | null | undefined): string {
  const p = presetOf(sheet)
  if (!p) return ''
  const short = countName(p.name)
  return SHEET_PRESETS.some(x => x.id !== p.id && countName(x.name) === short) ? p.name : short
}

/**
 * The preset a layout is a version of, e.g. a saved printer profile of 65 a sheet: the same
 * columns × rows, and of two such sheets (21 a sheet) the one closer in size.
 */
export function sheetIdOfLayout(l: Pick<SheetLayout, 'cols' | 'rows' | 'width' | 'height'>): SheetId | null {
  const off = (p: SheetLayout) => Math.abs(p.width - l.width) + Math.abs(p.height - l.height)
  return SHEET_PRESETS
    .filter(p => p.layout.cols === l.cols && p.layout.rows === l.rows)
    .sort((a, b) => off(a.layout) - off(b.layout))[0]?.id ?? null
}
