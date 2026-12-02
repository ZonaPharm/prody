'use client'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Hint, Meta, Note } from '@/components/ui/text'
import { LabelPreview, type FaceLabel } from '@/components/labels/label-face'
import { formatMoney } from '@/lib/deliveries/format'
import { faceSize, fitProblems, fullLabelFit, priceLabelFit, type TextFit } from '@/lib/labels/fit'
import {
  EXTRA_MAX, LABEL_SECTIONS, ROTATIONS, ROTATION_LABEL, TEXT_SIZES, TEXT_SIZE_LABEL,
  hasSections, presetOf, sheetShortName, type LabelOptions, type LabelSection,
} from '@/lib/labels/options'
import { DEFAULT_PRESET, SHEET_PRESETS } from '@/lib/labels/sheet'
import type { LabelKind } from '@/lib/label-kind'
import { cn } from '@/lib/utils'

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
    return {
      sheet, priceOnly,
      counts: f.showName ? [{ field: 'name' as const, label: 'Име', fit: f.name }] : [],
      problems: f.showName && !f.name.fits ? [{ field: 'name' as const, text: 'Името не се събира цялото дори с най-малкия шрифт: краят ще се отреже.' }] : [],
    }
  }
  const f = fullLabelFit({ name: face.name, description: face.description, code: face.code, priceText }, o, w, h)
  const counts: { field: 'name' | 'description' | 'extra'; label: string; fit: TextFit }[] = []
  if (o.name) counts.push({ field: 'name', label: 'Име', fit: f.name })
  if (o.description || hasSections(o)) counts.push({ field: 'description', label: hasSections(o) ? 'Текст (описание и др.)' : 'Описание', fit: f.description })
  if (o.extra) counts.push({ field: 'extra', label: 'Допълнителен ред', fit: f.extra })
  return { sheet, priceOnly, counts, problems: fitProblems(f, o) }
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
export function LabelSettings({ face, kind, options, onChange, oldText, sectionTexts }: {
  face: FaceLabel
  kind: LabelKind
  options: LabelOptions
  onChange: (o: LabelOptions) => void
  /** Text from the old "Етикет" tab (labels table), to move into the extra line. */
  oldText?: string
  /** The product's shop texts (usage, ingredients, warnings), to say which are empty. */
  sectionTexts?: Partial<Record<LabelSection, string>>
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
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {parts.map(p => (
                  <label key={p.key} className="flex cursor-pointer items-center gap-2 text-sm">
                    <Checkbox checked={options[p.key]} onCheckedChange={v => set(p.key, v === true)} />
                    {p.label}
                  </label>
                ))}
              </div>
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
            </>
          )}
          {priceOnly && <Meta>Продуктът е „Само цена“: малък стикер, по два в клетка.</Meta>}
        </div>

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

        <div className="space-y-2">
          <Label>Размер на текста</Label>
          <Choice value={options.textSize} options={TEXT_SIZES} label={v => TEXT_SIZE_LABEL[v]} onChange={v => set('textSize', v)} />
        </div>

        {!priceOnly && options.name && (
          <div className="space-y-2">
            <Label>Името на</Label>
            <Choice value={options.nameLines} options={[1, 2, 3] as const} label={v => `${v} ${v === 1 ? 'ред' : 'реда'}`} onChange={v => set('nameLines', v)} />
          </div>
        )}
      </div>

      {/* On a phone the label comes first, so it is in sight while the settings change. */}
      <div className="order-first lg:order-none lg:w-[22rem]">
        <LabelPreviewPanel face={face} kind={kind} options={options} />
      </div>
    </div>
  )
}
