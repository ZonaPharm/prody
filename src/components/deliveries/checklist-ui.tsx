'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AlertTriangle, Check, Loader2, PenLine, X, Lightbulb } from 'lucide-react'
import {
  KIND_LABEL,
  STEP_KINDS,
  countLabels,
  kindNeedsQty,
  otherPart,
  problemError,
  qtyQuestion,
  signalReason,
  storeCountText,
  type Problem,
  type ProblemKind,
  type RowState,
  type Step,
} from '@/lib/deliveries/checklist'
import { sofiaDateTime } from '@/lib/date-utils'
import { countText } from '@/lib/barcodes/count'
import { cn } from '@/lib/utils'
import { Meta, Note } from '@/components/ui/text'

/**
 * Shared pieces of the phase 3 checklists: the row's tick and "Не е наред"
 * buttons, the dialog that asks what is wrong, and the signature bar.
 */

export function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function rowTone(state: RowState | undefined): string {
  if (state?.problem) return 'bg-red-50/60'
  if (state?.checked) return 'bg-emerald-50/60'
  return ''
}

/**
 * The "this row is fine" switch of a checklist row: a big button with words on it
 * ("С етикет", "Получено", "В кашона") and a checkbox inside, green when on.
 * Disabled while the row has a problem.
 */
export function RowTick({ state, label, text, blockedText, onChange }: {
  state: { checked: boolean; problem: unknown } | undefined
  label: string
  /** The words on the button. */
  text: string
  /** Shown instead of the button while the row is marked "Само част" or "Не е наред". */
  blockedText?: string
  onChange: (on: boolean) => void
}) {
  const on = !!state?.checked && !state?.problem
  if (state?.problem) {
    return (
      <span className="inline-flex h-10 shrink-0 items-center rounded-lg border-2 border-dashed border-amber-300 bg-amber-50 px-3 text-sm font-medium text-amber-900">
        {blockedText ?? 'Отбелязан проблем'}
      </span>
    )
  }
  return (
    <label
      className={cn(
        'inline-flex h-10 shrink-0 cursor-pointer select-none items-center gap-2 rounded-lg border-2 px-3 text-sm font-semibold transition-colors',
        on ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-slate-700 hover:border-emerald-500',
      )}
    >
      <input
        type="checkbox"
        className="h-5 w-5 accent-emerald-800"
        aria-label={label}
        checked={on}
        onChange={e => onChange(e.target.checked)}
      />
      {text}
    </label>
  )
}

/** How a checklist screen works, in three short steps, above the list. */
export function ChecklistSteps({ steps }: { steps: React.ReactNode[] }) {
  return (
    <section className="rounded-lg border border-sky-200 bg-sky-50/60 p-3" aria-label="Как става">
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-sky-700">
        <Lightbulb className="h-3.5 w-3.5" aria-hidden />Как става
      </p>
      <ol className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
        {steps.map((step, i) => (
          <li key={i} className="flex gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-600 text-[11px] font-semibold text-white">{i + 1}</span>
            <span className="leading-snug text-sky-950">{step}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function ProblemButton({ state, onOpen, onClear }: { state: RowState | undefined; onOpen: () => void; onClear: () => void }) {
  return state?.problem ? (
    <Button variant="ghost" size="sm" onClick={onClear}><X className="mr-1 h-4 w-4" />Отмени</Button>
  ) : (
    <Button variant="outline" size="sm" className="text-red-700 border-red-200" onClick={onOpen}>
      <AlertTriangle className="mr-1 h-4 w-4" />Не е наред
    </Button>
  )
}

export function ProblemText({ step, problem, expected }: { step: Step; problem: Problem; expected?: number }) {
  const count = step === 'store' && expected != null ? storeCountText(problem, expected) : null
  if (count) {
    return (
      <div className="mt-1 text-sm font-semibold text-red-800" data-testid="row-count">
        {count}
        {problem.note ? <span className="font-normal"> · „{problem.note}“</span> : ''}
      </div>
    )
  }
  return (
    <div className="mt-1 text-sm text-red-800">
      {KIND_LABEL[step][problem.kind]}
      {kindNeedsQty(problem.kind) && `: ${problem.qty} бр.`}
      {problem.note ? ` · „${problem.note}“` : ''}
      {!signalReason(problem.kind) && <span className="text-xs text-slate-600"> (без сигнал)</span>}
    </div>
  )
}

export function ProblemDialog({ step, title, expected, hint, initial, onClose, onSave }: {
  step: Step
  title: string
  expected: number
  hint?: string
  /** Filled in already, e.g. from the scans: "Дошли са само 7". */
  initial?: { kind: ProblemKind; qty: number }
  onClose: () => void
  onSave: (p: Problem) => void
}) {
  const [kind, setKind] = useState<ProblemKind | null>(initial?.kind ?? null)
  const [qty, setQty] = useState(initial ? String(initial.qty) : '')
  const [rest, setRest] = useState(initial ? otherPart(expected, String(initial.qty)) : '')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  function save() {
    if (!kind) return setError('Изберете какво не е наред')
    const p: Problem = { kind, qty: kindNeedsQty(kind) ? (qty.trim() === '' ? NaN : Number(qty)) : 0, note: note.trim() || undefined }
    const err = problemError(step, p, expected)
    if (err) return setError(err)
    onSave(p)
  }

  const question = kind ? qtyQuestion(step, kind) : ''
  const pair = kind ? countLabels(step, kind) : null

  return (
    <Dialog open onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>Не е наред: {title}</DialogTitle></DialogHeader>
        <p className="text-sm text-slate-700">{hint ?? `Очакват се ${expected} бр.`}</p>
        <div className="grid grid-cols-2 gap-2">
          {STEP_KINDS[step].map(k => (
            <button key={k} type="button" onClick={() => { setKind(k); setError('') }}
              className={cn('rounded-md border px-3 py-2 text-sm text-left', kind === k ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-slate-50')}>
              {KIND_LABEL[step][k]}
            </button>
          ))}
        </div>
        {kind && pair && (
          <CountSplit
            expected={expected}
            labels={pair}
            have={qty}
            rest={rest}
            onHave={v => { setQty(v); setRest(otherPart(expected, v)); setError('') }}
            onRest={v => { setRest(v); setQty(otherPart(expected, v)); setError('') }}
          />
        )}
        {kind && !pair && kindNeedsQty(kind) && (
          <label className="block text-sm space-y-1">
            <span>{question}</span>
            <Input inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/[^0-9]/g, ''))} autoFocus aria-label={question} />
          </label>
        )}
        {kind && (
          <label className="block text-sm space-y-1">
            <span>Бележка{kind === 'other' ? '' : ' (по избор)'}</span>
            <Input value={note} onChange={e => setNote(e.target.value)} aria-label="Бележка" />
          </label>
        )}
        {kind && !signalReason(kind) && (
          <Note small>
            {step === 'label' ? 'Останалото остава в „Етикетиране“ за по-късно.' : 'Останалото остава готово в Офис за следващ курс.'} Не се праща сигнал.
          </Note>
        )}
        {kind && signalReason(kind) && (
          <Note small tone="warn">
            Админите получават сигнал с Вашето име.
            {step === 'store' && ' Липсващите бройки излизат от наличността на обекта, докато админ не реши.'}
            {step === 'pack' && ' Липсващите бройки вече не се броят за готови и се връщат в „Етикетиране“.'}
          </Note>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Отказ</Button>
          <Button onClick={save}>Готово</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The store's count after "Не е наред": what was sent, split into two linked
 * boxes ("Получени" + "Липсват"). The seller fills whichever number they have in
 * mind; the other follows, and the sentence under them says plainly what will be
 * written, so 1 typed for "1 missing" can't become "1 received" unnoticed.
 */
export function CountSplit({ expected, labels, have, rest, onHave, onRest }: {
  expected: number
  labels: { have: string; rest: string }
  have: string
  rest: string
  onHave: (v: string) => void
  onRest: (v: string) => void
}) {
  const h = have.trim() === '' ? null : Number(have)
  const r = rest.trim() === '' ? null : Number(rest)
  const valid = h != null && r != null && Number.isInteger(h) && Number.isInteger(r) && h + r === expected
  const digits = (v: string) => v.replace(/[^0-9]/g, '')
  return (
    <div className="space-y-2" data-testid="count-split">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-1.5 text-center">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Изпратени</div>
          <div className="flex h-12 items-center justify-center rounded-md border bg-slate-50 text-xl font-semibold tabular-nums">{expected}</div>
        </div>
        <div className="pb-3 text-lg text-muted-foreground">=</div>
        <label className="min-w-0">
          <span className="block text-xs font-medium text-emerald-800">{labels.have}</span>
          <Input
            className="h-12 text-center text-xl font-semibold tabular-nums border-emerald-300"
            inputMode="numeric"
            value={have}
            onChange={e => onHave(digits(e.target.value))}
            aria-label={`${labels.have} бр.`}
            autoFocus
          />
        </label>
        <div className="pb-3 text-lg text-muted-foreground">+</div>
        <label className="min-w-0">
          <span className="block text-xs font-medium text-red-700">{labels.rest}</span>
          <Input
            className="h-12 text-center text-xl font-semibold tabular-nums border-red-300"
            inputMode="numeric"
            value={rest}
            onChange={e => onRest(digits(e.target.value))}
            aria-label={`${labels.rest} бр.`}
          />
        </label>
      </div>
      <p className="text-xs text-muted-foreground">Попълнете което число знаете. Другото се смята само.</p>
      {valid && (
        <p className={cn('rounded-md px-3 py-2 text-sm font-semibold', r! > 0 ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800')} data-testid="count-sentence">
          Ще се запише: {labels.have.toLowerCase()} {h} бр., {labels.rest.toLowerCase()} {r} бр.
        </p>
      )}
    </div>
  )
}

/**
 * The bar at the bottom: who signs (the account), when, and what. "Подписвам"
 * opens a confirmation with the sentence the signature stands for.
 */
export function SignBar({ userName, summary, statement, warning, disabled, disabledReason, error, signing, onSign, children }: {
  userName: string
  summary: string
  statement: string
  /** Shown in the signature dialog above the statement, e.g. the rows that are short. */
  warning?: React.ReactNode
  disabled: boolean
  disabledReason?: string
  error?: string
  signing: boolean
  /** Resolves when the request is over (the screen shows its own error); the dialog then closes. */
  onSign: () => Promise<void>
  children?: React.ReactNode
}) {
  const now = useNow()
  const [open, setOpen] = useState(false)

  async function confirm() {
    await onSign()
    setOpen(false)
  }

  return (
    <>
      <div className="fixed bottom-[var(--bottom-nav-h)] left-0 right-0 lg:left-56 border-t bg-white/95 backdrop-blur px-4 py-2.5 z-20">
        {(error || (disabled && disabledReason)) && (
          <div className={cn('max-w-7xl pb-2 text-sm', error ? 'text-red-600' : 'text-amber-700')}>{error || disabledReason}</div>
        )}
        <div className="max-w-7xl flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <div className="truncate font-medium" suppressHydrationWarning>{userName}<span className="hidden sm:inline"> · {sofiaDateTime(now)}</span></div>
            <div className="truncate text-slate-600">{summary}</div>
          </div>
          {children}
          <Button className="shrink-0" disabled={disabled || signing} onClick={() => setOpen(true)}>
            <PenLine className="mr-2 h-4 w-4" />Подписвам
          </Button>
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader><DialogTitle>Подпис</DialogTitle></DialogHeader>
          {warning}
          <p className="text-sm">С подписа си казвате: „{statement}“</p>
          <Meta>{userName} · {sofiaDateTime(now)} · {summary}</Meta>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>Назад</Button>
            <Button onClick={confirm} disabled={signing}>
              {signing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}Подписвам
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** POST JSON and return the answer, or throw with the server's Bulgarian message. */
export async function postJson<T = any>(url: string, body: unknown, fallback: string): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  let data: any = {}
  try {
    data = await res.json()
  } catch {
    // An empty or non-JSON answer: use the fallback below.
  }
  if (!res.ok) throw new Error(data?.error || fallback)
  return data as T
}

/**
 * Under a row counted by scanning: "Сканирани 7 от 10" (red when too many), a
 * "−1" for a piece scanned by mistake, and, while the row is short, a button
 * that opens "Не е наред" with the scanned number filled in.
 */
export function ScanCount({ count, expected, shortText, onUndo, onShort }: {
  count: number
  expected: number
  /** "Дошли са само", "В кашона само"… followed by the number. */
  shortText?: string
  onUndo: () => void
  onShort?: () => void
}) {
  if (count <= 0) return null
  const over = count > expected
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 text-sm" data-testid="scan-count">
      <span className={cn('rounded px-1.5 py-0.5 font-semibold tabular-nums', over ? 'bg-red-600 text-white' : count === expected ? 'bg-emerald-100 text-emerald-900' : 'bg-sky-100 text-sky-900')}>
        {countText(count, expected)}
      </span>
      <button type="button" onClick={onUndo} className="rounded border px-1.5 py-0.5 text-xs text-slate-700 hover:bg-slate-50" aria-label="Махни една сканирана бройка">−1</button>
      {onShort && count < expected && (
        <button type="button" onClick={onShort} className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900 hover:bg-amber-100">
          {shortText ?? 'Само'} {count} бр.
        </button>
      )}
    </div>
  )
}

/** The moment a row is scanned it lights up green (keyed by the scan time so it plays every time). */
export function ScanFlash({ at }: { at?: number }) {
  if (!at) return null
  return <span key={at} aria-hidden className="pointer-events-none absolute inset-0 animate-scan-flash rounded" />
}
