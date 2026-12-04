import { code128Bars } from '@/lib/labels/code128'
import { wrapLines, priceStickerFit } from '@/lib/labels/cells'
import { LINE_HEIGHT } from '@/lib/labels/sheet'
import { DEFAULT_LABEL_OPTIONS, hasSections, textScale, type LabelOptions, type Rotation } from '@/lib/labels/options'

/** 1 pt in mm. */
const PT = 25.4 / 72
/** Average width of a character of Arial, in em (a little over the real one, to be safe); bold is wider. */
const CHAR_EM = 0.55
const CHAR_EM_BOLD = 0.6
/** Narrowest bar module, mm, that a till scanner still reads reliably. */
export const MIN_MODULE_MM = 0.19

/** The face of a label as it is laid out: turned 90° it is as wide as the cell is high. */
export function faceSize(width: number, height: number, rotate: Rotation): { w: number; h: number } {
  return rotate === 90 || rotate === 270 ? { w: height, h: width } : { w: width, h: height }
}

export type TextFit = {
  /** Characters on the label now. */
  used: number
  /** About how many characters fit (lines × characters a line). */
  max: number
  /** Lines it may take on the label, and lines the text needs. */
  lines: number
  needs: number
  /** False: the text is cut on print. */
  fits: boolean
}

function textFit(text: string, perLine: number, lines: number): TextFit {
  const per = Math.max(1, Math.floor(perLine))
  const needs = wrapLines(text, per)
  return { used: text.length, max: per * lines, lines, needs, fits: needs <= lines }
}

export type FullLabelFit = {
  pad: number
  /** Space above the name: the padding moved by the product's name shift. */
  padTop: number
  gap: number
  /** Space between the name and the description, and above the price. */
  descGap: number
  priceGap: number
  namePt: number
  nameLines: number
  descPt: number
  descLines: number
  extraPt: number
  extraLines: number
  barH: number
  codePt: number
  pricePt: number
  /** Width of the barcode, mm, and of one bar module: under MIN_MODULE_MM it may not scan. */
  barWidth: number
  module: number
  name: TextFit
  description: TextFit
  extra: TextFit
  /** The „Вносител: …“ line (set to print and filled in), up to 2 lines. */
  importerLines: number
  importer: TextFit
  /** Height everything but the description takes, mm; over the label's height: something is cut. */
  fixedHeight: number
  heightFits: boolean
  /** Width of the price, mm, and whether it fits across the label. */
  priceWidth: number
  priceFits: boolean
}

/** `description` is the whole text under the name: the description and the chosen shop texts (labelBodyText). */
export type LabelText = {
  name: string
  description: string
  code: string
  priceText: string
  /** The importer line as printed (importerLine), '' when it is not on the label. */
  importer?: string
}

/**
 * How a full label of w × h mm (the face: already turned, see faceSize) is laid out with
 * the product's settings. From a 70 × 37 mm label, scaled to the size with a floor so the
 * smallest stay readable, times the text size. The name takes its lines, the extra line
 * and the barcode and price their place at the bottom, and the description the height
 * that is left. With the default settings this is the label as it always was.
 */
export function fullLabelFit(t: LabelText, o: LabelOptions, w: number, h: number): FullLabelFit {
  const k = Math.max(0.5, Math.min(1.4, Math.min(w / 70, h / 37)))
  const s = textScale(o.textSize)
  const pad = Math.max(1, 1.8 * k)
  const gap = Math.max(0.6, 0.5 * k)
  // A size chosen in pt is used as it is; otherwise from the label's size, times the text size.
  const namePt = o.namePt ?? Math.max(6, 9 * k) * s
  const descPt = o.descPt ?? Math.max(5, 6.5 * k) * s
  const extraPt = descPt
  const pricePt = o.pricePt ?? Math.max(7, 11 * k) * s
  const nameEm = o.nameBold ? CHAR_EM_BOLD : CHAR_EM
  const descEm = o.descBold ? CHAR_EM_BOLD : CHAR_EM
  const priceEm = o.priceBold ? CHAR_EM_BOLD : CHAR_EM
  const padTop = Math.max(0, pad + o.nameShift)
  const descGap = Math.max(0, gap + o.nameGap)
  const priceGap = Math.max(0, gap + o.priceGap)
  const hasCode = o.barcode && Boolean(t.code)
  const codePt = hasCode && h >= 25 ? Math.max(5, 6 * k) : 0
  const barH = hasCode ? Math.max(4, Math.min(10, 7 * k)) : 0
  const innerW = Math.max(1, w - 2 * pad)

  const nameLines = o.name ? o.nameLines : 0
  const extraText = o.extra.trim()
  const extraPer = innerW / (extraPt * PT * descEm)
  const extraLines = extraText ? Math.min(2, Math.max(1, wrapLines(extraText, extraPer))) : 0
  // The importer line: the size of the description, up to 2 lines, wherever it is put.
  const importerText = (t.importer ?? '').trim()
  const importerLines = importerText ? Math.min(2, Math.max(1, wrapLines(importerText, extraPer))) : 0

  const fixedHeight =
    padTop + pad +
    nameLines * namePt * PT * LINE_HEIGHT +
    (extraLines ? gap + extraLines * extraPt * PT * LINE_HEIGHT : 0) +
    (importerLines ? gap + importerLines * extraPt * PT * LINE_HEIGHT : 0) +
    (hasCode ? barH + (codePt ? 0.3 + codePt * PT * 1.1 : 0) : 0) +
    (o.price ? priceGap + pricePt * PT : 0)
  const body = o.description || hasSections(o)
  const descLines = body ? Math.max(0, Math.floor((h - fixedHeight - descGap) / (descPt * PT * LINE_HEIGHT))) : 0

  const bars = hasCode ? code128Bars(t.code) : null
  const total = bars ? bars.total + 12 : 0
  const barWidth = total ? Math.min(innerW, total * 0.33) : 0
  const moduleMm = total ? barWidth / total : 0
  const priceWidth = o.price ? t.priceText.length * pricePt * PT * priceEm : 0

  return {
    pad, padTop, gap, descGap, priceGap, namePt, nameLines, descPt, descLines, extraPt, extraLines, barH, codePt, pricePt,
    barWidth, module: moduleMm,
    name: textFit(o.name ? t.name : '', innerW / (namePt * PT * nameEm), nameLines),
    description: textFit(body ? t.description : '', innerW / (descPt * PT * descEm), descLines),
    extra: textFit(extraText, extraPer, 2),
    importerLines,
    importer: textFit(importerText, extraPer, 2),
    fixedHeight,
    // A hair over (rounding) is not a problem on paper.
    heightFits: fixedHeight <= h + 0.2,
    priceWidth,
    priceFits: priceWidth <= innerW + 0.2,
  }
}

export type PriceLabelFit = ReturnType<typeof priceStickerFit> & {
  showName: boolean
  /** The whole name fits (at the automatic size: even at the smallest). */
  name: TextFit
  priceWidth: number
  priceFits: boolean
  heightFits: boolean
}

/** A „Само цена“ sticker (half a cell): the name above the price, or the price alone. */
export function priceLabelFit(name: string, priceText: string, o: LabelOptions, w: number, h: number): PriceLabelFit {
  const showName = o.priceName && name.trim() !== ''
  const auto = priceStickerFit(showName ? name : '', priceText, w, h)
  // Sizes chosen in pt replace the automatic ones; the gap above the price moves with priceGap.
  const f = { ...auto, namePt: o.namePt ?? auto.namePt, pricePt: o.pricePt ?? auto.pricePt, gap: Math.max(0, auto.gap + o.priceGap) }
  const innerW = Math.max(1, w - 2 * f.pad)
  const priceEm = o.priceBold ? CHAR_EM_BOLD : CHAR_EM
  // The name on a sticker is always regular (the sticker's look, as chosen).
  const nameEm = CHAR_EM
  const nameH = h - 2 * f.pad - f.pricePt * PT - (showName ? f.gap : 0)
  const lines = showName ? Math.max(0, Math.floor(nameH / (f.namePt * PT * 1.12))) : 0
  const priceWidth = priceText.length * f.pricePt * PT * priceEm
  return {
    ...f, showName,
    name: textFit(showName ? name : '', innerW / (f.namePt * PT * nameEm), lines),
    priceWidth,
    priceFits: priceWidth <= innerW + 0.2,
    heightFits: 2 * f.pad + f.pricePt * PT <= h + 0.2,
  }
}

export type FitProblem = { field: 'name' | 'description' | 'extra' | 'importer' | 'barcode' | 'price' | 'height'; text: string }

/** What does not fit on the label, in words for the product form; empty when all is well. */
export function fitProblems(f: FullLabelFit, o: LabelOptions = DEFAULT_LABEL_OPTIONS): FitProblem[] {
  const out: FitProblem[] = []
  if (o.name && !f.name.fits) out.push({ field: 'name', text: `Името е ${f.name.used} знака, събират се около ${f.name.max} (${f.name.lines} ${f.name.lines === 1 ? 'ред' : 'реда'}): краят ще се отреже.` })
  if ((o.description || hasSections(o)) && !f.description.fits) {
    const what = hasSections(o) ? 'Текстът' : 'Описанието'
    out.push({
      field: 'description',
      text: f.description.lines === 0
        ? `${what} не се събира: няма място за него на този етикет.`
        : `${what} е ${f.description.used} знака, събират се около ${f.description.max}: краят ще се отреже.`,
    })
  }
  if (!f.extra.fits) out.push({ field: 'extra', text: `Допълнителният ред е ${f.extra.used} знака, събират се около ${f.extra.max}: краят ще се отреже.` })
  if (!f.importer.fits) out.push({ field: 'importer', text: `Вносителят е ${f.importer.used} знака, събират се около ${f.importer.max}: краят ще се отреже. Съкрати го или намали шрифта на описанието.` })
  if (!f.heightFits) out.push({ field: 'height', text: 'Заглавието, баркодът и цената заедно са по-високи от етикета: нещо ще се отреже. Намали шрифта, редовете на името или разстоянията.' })
  if (!f.priceFits) out.push({ field: 'price', text: 'Цената е по-широка от етикета с този шрифт: ще се отреже. Намали шрифта на цената.' })
  if (f.module > 0 && f.module < MIN_MODULE_MM) out.push({ field: 'barcode', text: 'Баркодът е много тесен на този етикет и касата може да не го прочете. Махни го или избери по-голям етикет.' })
  return out
}
