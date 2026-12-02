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
  gap: number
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
}

/** `description` is the whole text under the name: the description and the chosen shop texts (labelBodyText). */
export type LabelText = { name: string; description: string; code: string; priceText: string }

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
  const namePt = Math.max(6, 9 * k) * s
  const descPt = Math.max(5, 6.5 * k) * s
  const extraPt = descPt
  const pricePt = Math.max(7, 11 * k) * s
  const hasCode = o.barcode && Boolean(t.code)
  const codePt = hasCode && h >= 25 ? Math.max(5, 6 * k) : 0
  const barH = hasCode ? Math.max(4, Math.min(10, 7 * k)) : 0
  const innerW = Math.max(1, w - 2 * pad)

  const nameLines = o.name ? o.nameLines : 0
  const extraText = o.extra.trim()
  const extraPer = innerW / (extraPt * PT * CHAR_EM)
  const extraLines = extraText ? Math.min(2, Math.max(1, wrapLines(extraText, extraPer))) : 0

  const used =
    2 * pad +
    nameLines * namePt * PT * LINE_HEIGHT +
    (extraLines ? gap + extraLines * extraPt * PT * LINE_HEIGHT : 0) +
    (hasCode ? barH + (codePt ? 0.3 + codePt * PT * 1.1 : 0) : 0) +
    (o.price ? gap + pricePt * PT : 0)
  const body = o.description || hasSections(o)
  const descLines = body ? Math.max(0, Math.floor((h - used - gap) / (descPt * PT * LINE_HEIGHT))) : 0

  const bars = hasCode ? code128Bars(t.code) : null
  const total = bars ? bars.total + 12 : 0
  const barWidth = total ? Math.min(innerW, total * 0.33) : 0
  const moduleMm = total ? barWidth / total : 0

  return {
    pad, gap, namePt, nameLines, descPt, descLines, extraPt, extraLines, barH, codePt, pricePt, barWidth, module: moduleMm,
    name: textFit(o.name ? t.name : '', innerW / (namePt * PT * CHAR_EM_BOLD), nameLines),
    description: textFit(body ? t.description : '', innerW / (descPt * PT * CHAR_EM), descLines),
    extra: textFit(extraText, extraPer, 2),
  }
}

export type PriceLabelFit = ReturnType<typeof priceStickerFit> & {
  showName: boolean
  /** The whole name fits even at the smallest size. */
  name: TextFit
}

/** A „Само цена“ sticker (half a cell): the name above the price, or the price alone. */
export function priceLabelFit(name: string, priceText: string, o: LabelOptions, w: number, h: number): PriceLabelFit {
  const showName = o.priceName && name.trim() !== ''
  const f = priceStickerFit(showName ? name : '', priceText, w, h)
  const innerW = Math.max(1, w - 2 * f.pad)
  const nameH = h - 2 * f.pad - f.pricePt * PT - f.gap
  const lines = Math.max(0, Math.floor(nameH / (f.namePt * PT * 1.12)))
  return { ...f, showName, name: textFit(showName ? name : '', innerW / (f.namePt * PT * CHAR_EM), lines) }
}

export type FitProblem = { field: 'name' | 'description' | 'extra' | 'barcode'; text: string }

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
  if (f.module > 0 && f.module < MIN_MODULE_MM) out.push({ field: 'barcode', text: 'Баркодът е много тесен на този етикет и касата може да не го прочете. Махни го или избери по-голям етикет.' })
  return out
}
