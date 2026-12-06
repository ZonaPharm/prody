'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Hint, Meta, Note } from '@/components/ui/text'
import { LabelPreview, type FaceLabel } from '@/components/labels/label-face'
import { formatMoney } from '@/lib/deliveries/format'
import { faceSize, fitProblems, fullLabelFit, priceLabelFit, type FitProblem, type TextFit } from '@/lib/labels/fit'
import {
  ALIGNS, ALIGN_LABEL, DEFAULT_LABEL_OPTIONS, EXTRA_MAX, GAP_RANGE, IMPORTER_POSITIONS, IMPORTER_POS_LABEL, LABEL_SECTIONS, NAME_SHIFT, PT_SIZES, ROTATIONS,
  ROTATION_LABEL, SHIFT_STEP, TEXT_SIZES, TEXT_SIZE_LABEL, hasSections, mmText, moreSettingsChanged, presetOf, ptText, sheetShortName,
  type LabelOptions, type LabelSection,
} from '@/lib/labels/options'
import { DEFAULT_PRESET, SHEET_PRESETS } from '@/lib/labels/sheet'
import type { LabelKind } from '@/lib/label-kind'
import { cn } from '@/lib/utils'
import { ChevronDown } from 'lucide-react'
import { useState, type ReactNode } from 'react'

/** The sheet the preview and the counts are for: the product's, else 24 a sheet. */
function previewSheet(o: LabelOptions) {
  return presetOf(o.sheet) ?? DEFAULT_PRESET
}

/** The label of the product as it prints with these settings, and what does not fit. */
export function labelCheck(face: FaceLabel, kind: LabelKind, o: LabelOptions) {
  const sheet = previewSheet(o)
  const priceOnly = kind === 'price'
  const cellW = priceOnly ? sheet.layout.width / 2 : sheet.layout.width
  const { w, h } = faceSize(cellW, sheet.layout.height, o.rotate)
  const priceText = formatMoney(face.price)
  if (priceOnly) {
    const f = priceLabelFit(face.name, priceText, o, w, h)
    const problems: FitProblem[] = []
    if (f.showName && !f.name.fits) {
      problems.push({ field: 'name', text: o.namePt == null
        ? 'Името не се събира цялото дори с най-малкия шрифт: краят ще се отреже.'
        : 'Името не се събира цялото с този шрифт: краят ще се отреже. Намали шрифта на името.' })
    }
    if (!f.heightFits) problems.push({ field: 'height', text: 'Цената е по-висока от стикера с този шрифт: ще се отреже.' })
    if (!f.priceFits) problems.push({ field: 'price', text: 'Цената е по-широка от стикера с този шрифт: ще се отреже. Намали шрифта на цената.' })
    return {
      sheet, priceOnly,
      counts: f.showName ? [{ field: 'name' as const, label: 'Име', fit: f.name }] : [],
      problems,
      sizes: { name: f.namePt, desc: null as number | null, price: f.pricePt },
    }
  }
  const f = fullLabelFit({ name: face.name, description: face.description, code: face.code, priceText, importer: face.importer }, o, w, h)
  const counts: { field: 'name' | 'description' | 'extra' | 'importer'; label: string; fit: TextFit }[] = []
  if (o.name) counts.push({ field: 'name', label: 'Име', fit: f.name })
  if (o.description || hasSections(o)) counts.push({ field: 'description', label: hasSections(o) ? 'Текст (описание и др.)' : 'Описание', fit: f.description })
  if (o.extra) counts.push({ field: 'extra', label: 'Допълнителен ред', fit: f.extra })
  if (f.importerLines > 0) counts.push({ field: 'importer', label: 'Вносител', fit: f.importer })
  return { sheet, priceOnly, counts, problems: fitProblems(f, o), sizes: { name: f.namePt, desc: f.descPt as number | null, price: f.pricePt } }
}

function CountLine({ label, fit }: { field?: string; label: string; fit: TextFit }) {
  return (
    <div className={cn('flex justify-between gap-2 text-xs', fit.fits ? 'text-muted-foreground' : 'font-medium text-red-600')}>
      <span>{label}</span>
      <span className="tabular-nums">{fit.used} / ~{fit.max} знака{fit.fits ? '' : ' (не се събира)'}</span>
    </div>
  )
}

/**
 * The label as it prints, with the character counts for the chosen sheet and what does
 * not fit. In "Информация" (compact) beside the description, and in the "Етикет" tab.
 */
export function LabelPreviewPanel({ face, kind, options, compact }: { face: FaceLabel; kind: LabelKind; options: LabelOptions; compact?: boolean }) {
  const c = labelCheck(face, kind, options)
  // As big as fits the panel (about 84 mm wide on screen), at most 2.5 times; compact
  // (beside the description) only changes the wording around it.
  const cellW = c.sheet.layout.width
  const zoom = Math.min(2.5, 84 / cellW)
  return (
    <div className="space-y-2 rounded-lg border bg-slate-50 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-sm font-medium">Етикетът</span>
        <Meta as="span">
          {sheetShortName(c.sheet.id)}{options.sheet ? '' : ' (размерът не е избран)'}{c.priceOnly ? ', „Само цена“ по 2 в клетка' : ''}
        </Meta>
      </div>
      <div className="max-w-full overflow-x-auto">
        <LabelPreview label={face} priceOnly={c.priceOnly} width={c.sheet.layout.width} height={c.sheet.layout.height} zoom={zoom} />
      </div>
      {kind === 'none' && <Hint small>Продуктът е „Готов“ и не минава през Етикетиране. Етикет се печата само ако го пуснеш от каталога.</Hint>}
      {c.counts.length > 0 && <div className="space-y-0.5">{c.counts.map(x => <CountLine key={x.label} {...x} />)}</div>}
      {c.problems.map(p => <Note key={p.field} tone="danger" small>{p.text}</Note>)}
    </div>
  )
}

/** A font size: „Авто“ (with the size it comes to now) or a size in pt. */
function PtSelect({ id, value, auto, onChange }: { id: string; value: number | null; auto: number | null; onChange: (v: number | null) => void }) {
  return (
    <select
      id={id}
      className="h-9 w-36 rounded-md border border-input bg-white px-2 text-sm"
      value={value == null ? '' : String(value)}
      onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">Авто{auto != null ? ` (${ptText(auto)})` : ''}</option>
      {PT_SIZES.map(v => <option key={v} value={String(v)}>{ptText(v)}</option>)}
    </select>
  )
}

/** A move in mm with − / + (or ↑ / ↓) and the value between them. */
function Stepper({ label, value, range, onChange, less = '−', more = '+' }: {
  label: string
  value: number
  range: { min: number; max: number }
  onChange: (v: number) => void
  less?: string
  more?: string
}) {
  const step = (d: number) => onChange(Math.min(range.max, Math.max(range.min, Math.round((value + d) * 10) / 10)))
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
      <span className="text-sm sm:min-w-[11rem]">{label}</span>
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" className="min-w-10" aria-label={`${label}: ${less}`}
          disabled={value <= range.min} onClick={() => step(-SHIFT_STEP)}>{less}</Button>
        <span className="w-16 text-center text-sm tabular-nums">{mmText(value)}</span>
        <Button type="button" size="sm" variant="outline" className="min-w-10" aria-label={`${label}: ${more}`}
          disabled={value >= range.max} onClick={() => step(SHIFT_STEP)}>{more}</Button>
      </div>
    </div>
  )
}

/**
 * Fonts and placement: a size in pt and bold for the name, the description and the
 * price, the alignment, and moving the name and the gaps by half millimetres. The
 * preview and the character counts follow every change.
 */
function TextStyle({ face, kind, options, onChange }: { face: FaceLabel; kind: LabelKind; options: LabelOptions; onChange: (o: LabelOptions) => void }) {
  const set = <K extends keyof LabelOptions>(k: K, v: LabelOptions[K]) => onChange({ ...options, [k]: v })
  const priceOnly = kind === 'price'
  const sizes = labelCheck(face, kind, options).sizes
  const auto = (k: 'namePt' | 'descPt' | 'pricePt', v: number | null) => (options[k] == null ? v : null)
  const rows: { key: 'namePt' | 'descPt' | 'pricePt'; bold?: 'nameBold' | 'descBold' | 'priceBold'; label: string; size: number | null; show: boolean }[] = [
    { key: 'namePt', bold: priceOnly ? undefined : 'nameBold', label: priceOnly ? 'Име' : 'Заглавие (име)', size: sizes.name, show: priceOnly ? options.priceName : options.name },
    { key: 'descPt', bold: 'descBold', label: 'Описание', size: sizes.desc, show: !priceOnly && (options.description || hasSections(options) || !!options.extra || options.importer) },
    { key: 'pricePt', bold: 'priceBold', label: 'Цена', size: sizes.price, show: priceOnly || options.price },
  ]
  const keys = ['namePt', 'descPt', 'pricePt', 'nameBold', 'descBold', 'priceBold', 'align', 'nameShift', 'nameGap', 'priceGap', 'textSize'] as const
  const changed = keys.some(k => options[k] !== DEFAULT_LABEL_OPTIONS[k])
  const reset = () => {
    const o = { ...options }
    for (const k of keys) (o as Record<string, unknown>)[k] = DEFAULT_LABEL_OPTIONS[k]
    onChange(o)
  }

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label>Шрифт</Label>
        <div className="space-y-2">
          {rows.filter(r => r.show).map(r => (
            <div key={r.key} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <label htmlFor={`label_${r.key}`} className="w-full text-sm sm:w-auto sm:min-w-[8.5rem]">{r.label}</label>
              <PtSelect id={`label_${r.key}`} value={options[r.key]} auto={auto(r.key, r.size)} onChange={v => set(r.key, v)} />
              {r.bold && (
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={options[r.bold]} onCheckedChange={v => set(r.bold!, v === true)} />
                  <span className="font-bold">Удебелен</span>
                </label>
              )}
            </div>
          ))}
        </div>
        <Meta>„Авто“ се нагажда по размера на етикета. Допълнителният ред и вносителят са с шрифта на описанието. Броят знаци и проверката дали се събира се сменят веднага.</Meta>
      </div>

      <div className="space-y-2">
        <Label>Общ размер на „Авто“ текстовете</Label>
        <Choice value={options.textSize} options={TEXT_SIZES} label={v => TEXT_SIZE_LABEL[v]} onChange={v => set('textSize', v)} />
      </div>

      <div className="space-y-2">
        <Label>Подравняване</Label>
        <Choice value={options.align} options={ALIGNS} label={v => ALIGN_LABEL[v]} onChange={v => set('align', v)} />
      </div>

      <div className="space-y-2">
        <Label>Разположение</Label>
        <div className="space-y-2">
          {!priceOnly && options.name && (
            <Stepper label="Заглавието" value={options.nameShift} range={NAME_SHIFT} less="↑ Нагоре" more="↓ Надолу"
              onChange={v => set('nameShift', v)} />
          )}
          {!priceOnly && options.name && (options.description || hasSections(options)) && (
            <Stepper label="Заглавие – описание" value={options.nameGap} range={GAP_RANGE} less="По-близо" more="По-далеч"
              onChange={v => set('nameGap', v)} />
          )}
          {(priceOnly ? options.priceName : options.price) && (
            <Stepper label={priceOnly ? 'Име – цена' : 'Разстояние до цената'} value={options.priceGap} range={GAP_RANGE} less="По-близо" more="По-далеч"
              onChange={v => set('priceGap', v)} />
          )}
        </div>
        <Meta>По половин милиметър. 0 е както е по подразбиране.</Meta>
      </div>

      {changed && (
        <Button type="button" size="sm" variant="ghost" onClick={reset}>Върни шрифта и разположението по подразбиране</Button>
      )}
    </div>
  )
}

function Choice<T extends string | number>({ value, options, label, onChange }: { value: T; options: readonly T[]; label: (v: T) => string; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map(v => (
        <Button key={String(v)} type="button" size="sm" variant={value === v ? 'default' : 'outline'} onClick={() => onChange(v)}>
          {label(v)}
        </Button>
      ))}
    </div>
  )
}

/**
 * The "Етикет" tab of a product: what goes on its label and how, with the label beside
 * it as it will print. Nothing set = the label as it always was.
 */
export function LabelSettings({ face, kind, options, onChange, oldText, sectionTexts, importer }: {
  face: FaceLabel
  kind: LabelKind
  options: LabelOptions
  onChange: (o: LabelOptions) => void
  /** Text from the old "Етикет" tab (labels table), to move into the extra line. */
  oldText?: string
  /** The product's shop texts (usage, ingredients, warnings), to say which are empty. */
  sectionTexts?: Partial<Record<LabelSection, string>>
  /** The product's importer as typed in „Информация“, to say when it is empty. */
  importer?: string
}) {
  const set = <K extends keyof LabelOptions>(k: K, v: LabelOptions[K]) => onChange({ ...options, [k]: v })
  const priceOnly = kind === 'price'
  const parts: { key: 'name' | 'description' | 'barcode' | 'price'; label: string }[] = [
    { key: 'name', label: 'Име' },
    { key: 'description', label: 'Описание' },
    { key: 'barcode', label: 'Баркод' },
    { key: 'price', label: 'Цена' },
  ]
  const old = (oldText ?? '').trim()

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-5">
        <Hint small>По избор. Ако не пипнеш нищо, етикетът се печата както досега. Настройките важат за всеки печат: от Етикетиране и от каталога.</Hint>

        <div className="space-y-2">
          <Label htmlFor="label_sheet">Размер на етикета</Label>
          <select
            id="label_sheet"
            className="block h-10 w-full max-w-sm rounded-md border border-input bg-white px-3 text-sm"
            value={options.sheet ?? ''}
            onChange={e => set('sheet', e.target.value || null)}
          >
            <option value="">Без значение (листът, избран при печат)</option>
            {SHEET_PRESETS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <Meta>Ако в един печат има продукти за различни листове, печатът ги разделя и казва кой лист да сложиш отгоре.</Meta>
        </div>

        <div className="space-y-2">
          <Label>Какво има на етикета</Label>
          {priceOnly ? (
            <Choice value={options.priceName ? 'name' : 'price'} options={['price', 'name'] as const}
              label={v => (v === 'price' ? 'Само цена' : 'Име и цена')}
              onChange={v => set('priceName', v === 'name')} />
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {parts.map(p => (
                <label key={p.key} className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={options[p.key]} onCheckedChange={v => set(p.key, v === true)} />
                  {p.label}
                </label>
              ))}
            </div>
          )}
          {priceOnly && <Meta>Продуктът е „Само цена“: малък стикер, по два в клетка.</Meta>}
        </div>

        {!priceOnly && options.name && (
          <div className="space-y-2">
            <Label>На колко реда е името</Label>
            <Choice value={options.nameLines} options={[1, 2, 3] as const} label={v => `${v} ${v === 1 ? 'ред' : 'реда'}`} onChange={v => set('nameLines', v)} />
          </div>
        )}

        <MoreSettings changed={moreSettingsChanged(options)} openAtStart={!!old && old !== options.extra}>
          {!priceOnly && (
            <div className="space-y-2">
              <Label>Още текст на етикета</Label>
              <div className="space-y-1.5 pt-1">
                <Meta>По избор и от „За уебсайта“, след описанието:</Meta>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {LABEL_SECTIONS.map(sec => {
                    const empty = sectionTexts ? !(sectionTexts[sec.key] ?? '').trim() : false
                    return (
                      <label key={sec.key} className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox checked={options[sec.key]} onCheckedChange={v => set(sec.key, v === true)} />
                        {sec.label}
                        {empty && <span className="text-xs text-muted-foreground">(празно)</span>}
                      </label>
                    )
                  })}
                </div>
              </div>
              <div className="space-y-1.5 pt-1">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox checked={options.importer} onCheckedChange={v => set('importer', v === true)} />
                  Вносител
                  {importer !== undefined && !importer.trim() && <span className="text-xs text-muted-foreground">(празно: попълни го в „Информация“)</span>}
                </label>
                {options.importer && (
                  <div className="space-y-1.5 pl-6">
                    <Meta>Къде на етикета:</Meta>
                    <Choice value={options.importerPos} options={IMPORTER_POSITIONS} label={v => IMPORTER_POS_LABEL[v]} onChange={v => set('importerPos', v)} />
                  </div>
                )}
              </div>
            </div>
          )}

          {!priceOnly && (
            <div className="space-y-2">
              <Label htmlFor="label_extra">Допълнителен ред</Label>
              <Input id="label_extra" maxLength={EXTRA_MAX} value={options.extra} placeholder="Например: Само за външна употреба"
                onChange={e => set('extra', e.target.value)} />
              <Meta>Кратък текст най-долу на етикета, до {EXTRA_MAX} знака.</Meta>
              {old && old !== options.extra && (
                <div className="space-y-2 rounded-md border border-dashed p-2 text-sm">
                  <div className="text-xs text-muted-foreground">Стар текст на етикета (не се печата):</div>
                  <div className="whitespace-pre-wrap">{old}</div>
                  <Button type="button" size="sm" variant="outline" onClick={() => set('extra', old.replace(/\s+/g, ' ').slice(0, EXTRA_MAX))}>
                    Сложи го като допълнителен ред
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <Label>Завъртане</Label>
            <Choice value={options.rotate} options={ROTATIONS} label={v => ROTATION_LABEL[v]} onChange={v => set('rotate', v)} />
            <Meta>Завъртян, текстът върви по дължината на етикета: за тесни и високи опаковки.</Meta>
          </div>

          <TextStyle face={face} kind={kind} options={options} onChange={onChange} />
        </MoreSettings>

        {/* On a phone the label above is out of sight by now: once more under the fonts. */}
        <div className="lg:hidden">
          <LabelPreviewPanel face={face} kind={kind} options={options} />
        </div>
      </div>

      {/* On a phone the label comes first; on a computer it stays in sight while the settings scroll. */}
      <div className="order-first lg:order-none lg:sticky lg:top-4 lg:w-[22rem] lg:self-start">
        <LabelPreviewPanel face={face} kind={kind} options={options} />
      </div>
    </div>
  )
}

/**
 * „Още настройки“: everything but the main choices, closed until opened (it
 * opens by itself when something there is set), so the tab starts short.
 */
function MoreSettings({ changed, openAtStart, children }: { changed: number; openAtStart?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(changed > 0 || !!openAtStart)
  return (
    <div className="rounded-lg border">
      <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)}
        className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-slate-900">Още настройки</span>
          <span className="block text-xs text-muted-foreground">
            {changed > 0 ? `Променени: ${changed}. ` : ''}Текст от уебсайта, вносител, допълнителен ред, завъртане, шрифт и разположение.
          </span>
        </span>
        <ChevronDown className={cn('h-5 w-5 shrink-0 text-slate-400 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && <div className="space-y-5 border-t px-3 pb-4 pt-3">{children}</div>}
    </div>
  )
}
