import type { CSSProperties, ReactNode } from 'react'
import { Barcode } from '@/components/labels/barcode'
import { formatMoney } from '@/lib/deliveries/format'
import { NAME_LINE_HEIGHT } from '@/lib/labels/cells'
import { faceSize, fullLabelFit, priceLabelFit } from '@/lib/labels/fit'
import { LINE_HEIGHT } from '@/lib/labels/sheet'
import type { Align, LabelOptions, Rotation } from '@/lib/labels/options'
import { cn } from '@/lib/utils'

/** What a label shows; a PrintLabel is one. */
export type FaceLabel = {
  name: string
  description: string
  price: number | null
  code: string
  /** The „Вносител: …“ line when the product prints it (importerLine), else '' or missing. */
  importer?: string
  options: LabelOptions
}

const FONT = 'Arial, Helvetica, sans-serif'
const ALIGN_CSS: Record<Align, { items: string; text: string }> = {
  left: { items: 'items-start', text: 'text-left' },
  center: { items: 'items-center', text: 'text-center' },
  right: { items: 'items-end', text: 'text-right' },
}
const clamp = (lines: number): CSSProperties => ({ display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' })

/**
 * The face of a label in a cell of width × height mm, turned as the product is set:
 * turned 90° the face is as wide as the cell is high and is rotated into the cell.
 */
function Turned({ width, height, rotate, children }: { width: number; height: number; rotate: Rotation; children: (w: number, h: number) => ReactNode }) {
  const { w, h } = faceSize(width, height, rotate)
  if (rotate === 0) return <>{children(w, h)}</>
  return (
    <div className="relative h-full w-full overflow-hidden">
      <div
        className="absolute left-1/2 top-1/2"
        style={{ width: `${w}mm`, height: `${h}mm`, transform: `translate(-50%, -50%) rotate(${rotate}deg)` }}
      >
        {children(w, h)}
      </div>
    </div>
  )
}

/**
 * A full label: the name in bold, the description under it, the extra line, then the
 * barcode and the price; each can be left off in the product's settings.
 */
export function LabelFace({ label, width, height }: { label: FaceLabel; width: number; height: number }) {
  const o = label.options
  return (
    <Turned width={width} height={height} rotate={o.rotate}>
      {(w, h) => {
        const priceText = formatMoney(label.price)
        const m = fullLabelFit({ name: label.name, description: label.description, code: label.code, priceText, importer: label.importer }, o, w, h)
        const pt = (n: number) => `${n}pt`
        const a = ALIGN_CSS[o.align]
        const weight = (bold: boolean) => (bold ? 700 : 400)
        // The importer line where the product puts it; the gap on the side towards the rest.
        const importer = (pos: typeof o.importerPos) => m.importerLines > 0 && o.importerPos === pos && (
          <div className="w-full shrink-0" style={{
            fontSize: pt(m.extraPt), fontWeight: weight(o.descBold), ...clamp(m.importerLines),
            [pos === 'top' || pos === 'beforeCode' ? 'marginBottom' : 'marginTop']: `${m.gap}mm`,
          }}>{label.importer}</div>
        )
        return (
          <div
            className={cn('flex h-full w-full flex-col overflow-hidden text-black', a.items, a.text)}
            style={{ padding: `${m.padTop}mm ${m.pad}mm ${m.pad}mm`, fontFamily: FONT, lineHeight: LINE_HEIGHT }}
          >
            {importer('top')}
            {m.nameLines > 0 && (
              <div className="w-full shrink-0" style={{ fontSize: pt(m.namePt), fontWeight: weight(o.nameBold), ...clamp(m.nameLines) }}>{label.name}</div>
            )}
            {importer('afterName')}
            <div className="min-h-0 w-full flex-1 overflow-hidden">
              {label.description && m.descLines > 0 && (
                <div style={{ fontSize: pt(m.descPt), fontWeight: weight(o.descBold), marginTop: `${m.descGap}mm`, ...clamp(m.descLines) }}>{label.description}</div>
              )}
            </div>
            {m.extraLines > 0 && (
              <div className="w-full shrink-0" style={{ fontSize: pt(m.extraPt), fontWeight: weight(o.descBold), marginBottom: `${m.gap}mm`, ...clamp(m.extraLines) }}>{o.extra}</div>
            )}
            {importer('beforeCode')}
            {m.barH > 0 && <Barcode code={label.code} height={m.barH} maxWidth={w - 2 * m.pad} textPt={m.codePt} />}
            {o.price && (
              <div className="shrink-0 whitespace-nowrap" style={{ fontSize: pt(m.pricePt), fontWeight: weight(o.priceBold), lineHeight: 1, marginTop: `${m.priceGap}mm` }}>{priceText}</div>
            )}
            {importer('bottom')}
          </div>
        )
      }}
    </Turned>
  )
}

/**
 * A cell of price-only stickers ("Само цена"): side by side, a dashed line to cut along
 * between them. Each has the whole name of the product on top (unless set to the price
 * alone) and the price under it.
 */
export function PriceCell({ labels, width, height }: { labels: (FaceLabel | null)[]; width: number; height: number }) {
  const w = width / labels.length
  return (
    <div className="flex h-full w-full text-black" style={{ fontFamily: FONT }}>
      {labels.map((l, i) => (
        <div
          key={i}
          className="h-full overflow-hidden"
          style={{ width: `${w}mm`, borderLeft: i > 0 ? '0.2mm dashed #9ca3af' : undefined }}
        >
          {l && <PriceFace label={l} width={w} height={height} />}
        </div>
      ))}
    </div>
  )
}

export function PriceFace({ label, width, height }: { label: FaceLabel; width: number; height: number }) {
  return (
    <Turned width={width} height={height} rotate={label.options.rotate}>
      {(w, h) => {
        const price = formatMoney(label.price)
        const o = label.options
        const f = priceLabelFit(label.name, price, o, w, h)
        return (
          <div className={cn('flex h-full w-full flex-col justify-center', ALIGN_CSS[o.align].items, ALIGN_CSS[o.align].text)} style={{ padding: `${f.pad}mm`, fontFamily: FONT }}>
            {f.showName && <div className="w-full" style={{ fontSize: `${f.namePt}pt`, fontWeight: 400, lineHeight: NAME_LINE_HEIGHT, overflowWrap: 'anywhere' }}>{label.name}</div>}
            <div className="whitespace-nowrap" style={{ fontSize: `${f.pricePt}pt`, fontWeight: o.priceBold ? 700 : 400, lineHeight: 1, marginTop: f.showName ? `${f.gap}mm` : undefined }}>{price}</div>
          </div>
        )
      }}
    </Turned>
  )
}

/**
 * The label as it prints, for the product form: one cell of the sheet at its real size in
 * mm, magnified `zoom` times (a price-only cell holds two stickers of the product).
 */
export function LabelPreview({ label, priceOnly, width, height, zoom = 2 }: { label: FaceLabel; priceOnly: boolean; width: number; height: number; zoom?: number }) {
  return (
    <div style={{ width: `${width * zoom}mm`, height: `${height * zoom}mm` }}>
      <div
        className="origin-top-left bg-white outline outline-1 outline-slate-300"
        style={{ width: `${width}mm`, height: `${height}mm`, transform: `scale(${zoom})` }}
      >
        {priceOnly ? <PriceCell labels={[label, label]} width={width} height={height} /> : <LabelFace label={label} width={width} height={height} />}
      </div>
    </div>
  )
}
