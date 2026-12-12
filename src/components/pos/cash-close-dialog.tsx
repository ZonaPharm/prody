'use client'

import { useEffect, useState } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Note } from '@/components/ui/text'
import { parseCash } from '@/lib/pos/cash-close'
import { euroBg } from '@/lib/pos/change'
import { sofiaTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'
import type { TillDevice } from '@/lib/fiscal/server'
import { runDeviceCommand } from './fiscal/device-command'

type Info = {
  day: string
  has_device: boolean
  opening: number | null
  device_money: { deposits: number; withdrawals: number } | null
  counts_today: number
  count_current?: boolean
  /** The Z report ran after the last sale today: nothing is left to do. */
  day_closed_at?: string | null
  last: { id: string; difference: number; difference_text: string; created_at: string; left_for_tomorrow: number } | null
}

type Result = {
  id: string
  difference: number
  difference_text: string
  card_difference: number | null
  card_difference_text: string | null
  handed_over: number
}

const asText = (n: number | null | undefined) => (n == null ? '' : n.toFixed(2).replace('.', ','))

/**
 * „Край на деня“: ONE path for the seller (12.12.2026, Владимир: two places and
 * five numbers would confuse them). The till's „Край на деня“ and „Z отчет“ in
 * „Касов апарат“ both open this window:
 *   1. one big field: how much money is in the drawer (a blind count: Prody never
 *      shows the expected sum first); the rest (card terminal total, what stays for
 *      tomorrow, разменни / money taken out without a device) is under „Още“,
 *      filled in already;
 *   2. the difference at once (+ a short reason when there is one);
 *   3. in a store with a касов апарат, „Пусни Z отчет“ on the same screen.
 * A count made after the last sale is enough for the Z report (count_current);
 * without an answer from Prody the Z report can still run (it is required daily).
 * Every count is kept for the CEO (src/lib/pos/cash-close.ts).
 */
export function CashCloseDialog({ open, onClose, storeId, storeName, device = null, onPrinted }: {
  open: boolean
  onClose: () => void
  storeId: string
  storeName: string
  /** The store's касов апарат on this till: then the Z report is the last step. */
  device?: TillDevice | null
  onPrinted?: (delayMs?: number) => void
}) {
  const [info, setInfo] = useState<Info | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [counted, setCounted] = useState('')
  const [opening, setOpening] = useState('')
  const [withdrawn, setWithdrawn] = useState('')
  const [cardTerminal, setCardTerminal] = useState('')
  const [left, setLeft] = useState('')
  const [more, setMore] = useState(false)
  const [recount, setRecount] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [note, setNote] = useState('')
  const [noteSaved, setNoteSaved] = useState(false)
  const [z, setZ] = useState<{ busy: boolean; done: boolean; error: string | null }>({ busy: false, done: false, error: null })

  useEffect(() => {
    if (!open) return
    let gone = false
    // Fresh every time the window opens: another seller may have counted meanwhile.
    /* eslint-disable react-hooks/set-state-in-effect */
    setInfo(null); setLoadError(null); setResult(null); setProblem(null); setRecount(false); setMore(false)
    setCounted(''); setWithdrawn(''); setCardTerminal(''); setNote(''); setNoteSaved(false)
    setZ({ busy: false, done: false, error: null })
    /* eslint-enable react-hooks/set-state-in-effect */
    fetch(`/api/pos/cash-close?store=${storeId}`, { cache: 'no-store' })
      .then(async r => {
        const d = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(d.error || 'Не можа да се прочете')
        return d as Info
      })
      .then(d => {
        if (gone) return
        setInfo(d)
        setOpening(asText(d.opening))
        // What stays for tomorrow: as much as there was this morning.
        setLeft(asText(d.has_device ? d.device_money?.deposits || null : d.opening))
        // First close of a store without a касов апарат: the разменни must be typed.
        if (!d.has_device && d.opening == null) setMore(true)
      })
      .catch(e => { if (!gone) setLoadError(e instanceof Error ? e.message : 'Няма връзка') })
    return () => { gone = true }
  }, [open, storeId])

  const runZ = async () => {
    if (!device) return
    setZ({ busy: true, done: false, error: null })
    const r = await runDeviceCommand(device, 'zreport', undefined, onPrinted)
    setZ({ busy: false, done: r.ok, error: r.ok ? null : r.text })
  }

  const save = async () => {
    if (!info) return
    const c = parseCash(counted)
    if (c === null) { setProblem('Напишете колко пари преброихте, например 245,50'); return }
    const o = info.has_device ? 0 : (opening.trim() === '' ? 0 : parseCash(opening))
    if (o === null) { setMore(true); setProblem('Проверете разменните сутринта'); return }
    const w = withdrawn.trim() === '' ? 0 : parseCash(withdrawn)
    if (w === null) { setMore(true); setProblem('Проверете изнесените пари'); return }
    const t = cardTerminal.trim() === '' ? null : parseCash(cardTerminal)
    if (cardTerminal.trim() !== '' && t === null) { setMore(true); setProblem('Проверете сумата от терминала'); return }
    let l = left.trim() === '' ? 0 : parseCash(left)
    if (l === null) { setMore(true); setProblem('Проверете колко оставяте за утре'); return }
    // Less money than the usual разменни: everything stays in the drawer.
    if (l > c) l = c
    setProblem(null)
    setSaving(true)
    try {
      const r = await fetch('/api/pos/cash-close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: storeId, counted: c, left_for_tomorrow: l, card_terminal: t,
          ...(info.has_device ? {} : { opening: o, withdrawn: w }),
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не можа да се запише')
      setResult(d as Result)
      setLeft(asText(l))
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Няма връзка. Опитайте пак.')
    } finally {
      setSaving(false)
    }
  }

  const saveNote = async () => {
    if (!result || !note.trim()) return
    setSaving(true)
    try {
      const r = await fetch('/api/pos/cash-close', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: result.id, note: note.trim() }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Бележката не се записа')
      setNoteSaved(true)
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Няма връзка')
    } finally {
      setSaving(false)
    }
  }

  // After the day's Z report a count is still kept, but no second Z is offered.
  const zStep = device && !info?.day_closed_at && (
    <ZStep busy={z.busy} done={z.done} error={z.error} onRun={() => void runZ()} onClose={onClose} />
  )
  // The Z report already ran after the last sale: the day is closed, no second Z.
  const dayClosed = !!(device && info?.day_closed_at && !recount && !result && !z.done)
  // Counted after the last sale already: straight to the Z report.
  const alreadyCounted = !dayClosed && !!(device && info?.count_current && info.last && !recount && !result)

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && !z.busy) onClose() }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md" data-testid="cash-close">
        <DialogHeader>
          <DialogTitle>Край на деня · {storeName}</DialogTitle>
        </DialogHeader>

        {loadError && (
          device ? (
            <div className="space-y-3" data-testid="close-offline">
              <Note tone="warn">Няма връзка с Prody и парите не могат да се преброят тук. Пуснете Z отчета, а касата пребройте, когато интернетът се върне.</Note>
              {zStep}
            </div>
          ) : <Note tone="danger">{loadError}</Note>
        )}
        {!info && !loadError && <p className="py-6 text-center text-sm text-muted-foreground">Зареждане…</p>}

        {dayClosed && info?.day_closed_at && (
          <div className="space-y-3" data-testid="close-day-closed">
            <Note tone="success">
              Денят е приключен: Z отчетът е пуснат в {sofiaTime(info.day_closed_at)}.
              {info.last && <> Касата е преброена в {sofiaTime(info.last.created_at)}: <b>{info.last.difference_text}</b>.</>}
            </Note>
            <Button className="h-11 w-full" onClick={onClose}>Готово</Button>
            <button type="button" className="w-full text-center text-sm text-muted-foreground underline" onClick={() => setRecount(true)}>
              {info.last ? 'Преброй пак' : 'Преброй касата'}
            </button>
          </div>
        )}

        {alreadyCounted && info?.last && (
          <div className="space-y-3" data-testid="close-already">
            <Note tone={info.last.difference === 0 ? 'success' : 'warn'}>
              Касата е преброена в {sofiaTime(info.last.created_at)}: <b>{info.last.difference_text}</b>.
            </Note>
            {zStep}
            {!z.done && !z.busy && (
              <button type="button" className="w-full text-center text-sm text-muted-foreground underline" onClick={() => setRecount(true)}>
                Преброй пак
              </button>
            )}
          </div>
        )}

        {info && !result && !alreadyCounted && !dayClosed && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save() }}>
            <Field label="Колко пари има в касата?" hint="Пребройте всички пари в брой в касата сега, с разменните.">
              <MoneyInput value={counted} onChange={setCounted} testId="close-counted" big autoFocus />
            </Field>

            <button type="button" onClick={() => setMore(m => !m)} data-testid="close-more"
              className="flex w-full items-center justify-between rounded-md border px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50">
              <span>Още: {info.has_device ? 'терминал, за утре' : 'разменни, изнесени, терминал, за утре'}</span>
              <ChevronDown className={cn('h-4 w-4 transition-transform', more && 'rotate-180')} />
            </button>

            {more && (
              <div className="space-y-4 rounded-md border bg-slate-50 p-3">
                {info.has_device ? (
                  <Hint small>
                    Внесените и изнесените пари касовият апарат отчита сам: днес внесени {euroBg(info.device_money?.deposits ?? 0)}, изнесени {euroBg(info.device_money?.withdrawals ?? 0)}.
                  </Hint>
                ) : (
                  <>
                    <Field label="Разменни сутринта" hint={info.opening == null ? 'Колко пари имаше в касата, когато отворихте. После Prody ги помни сам.' : 'Колкото оставихте вчера. Променете само ако е било друго.'}>
                      <MoneyInput value={opening} onChange={setOpening} testId="close-opening" />
                    </Field>
                    <Field label="Изнесени пари през деня" hint="Взети от касата за офиса, банката или разход. Празно = нищо.">
                      <MoneyInput value={withdrawn} onChange={setWithdrawn} testId="close-withdrawn" />
                    </Field>
                  </>
                )}
                <Field label="Карта: сумата от отчета на терминала" hint="Само ако сте пуснали отчета за деня на терминала.">
                  <MoneyInput value={cardTerminal} onChange={setCardTerminal} testId="close-card" />
                </Field>
                <Field label="Оставям в касата за утре" hint="Разменните. Останалото се предава.">
                  <MoneyInput value={left} onChange={setLeft} testId="close-left" />
                </Field>
              </div>
            )}

            {problem && <Note tone="danger" small>{problem}</Note>}
            <Button type="submit" className="h-12 w-full text-base" disabled={saving} data-testid="close-save">
              {saving ? 'Записване…' : 'Провери'}
            </Button>
          </form>
        )}

        {result && (
          <div className="space-y-4" data-testid="close-result">
            <ResultBox diff={result.difference} text={result.difference_text} label="Пари в брой" />
            {result.card_difference != null && result.card_difference_text && (
              <ResultBox diff={result.card_difference} text={result.card_difference_text} label="Карта спрямо терминала" small />
            )}
            <p className="text-base">
              Предавате <b className="tabular-nums">{euroBg(result.handed_over)}</b>
              {parseCash(left) ? <>, оставяте <b className="tabular-nums">{euroBg(parseCash(left) ?? 0)}</b> за утре</> : null}.
            </p>

            {(result.difference !== 0 || (result.card_difference ?? 0) !== 0) && !z.done && (
              noteSaved ? (
                <Note tone="success" small>Бележката е записана.</Note>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Защо има разлика? (кратко, за управителя)</p>
                  <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2} data-testid="close-note" placeholder="напр. ресто 5 € от вчера, бон на стойност…" />
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button variant="outline" className="h-11 sm:flex-1" disabled={z.busy} onClick={() => { setResult(null); setProblem(null) }}>Преброй пак</Button>
                    <Button variant="outline" className="h-11 sm:flex-1" disabled={saving || !note.trim()} onClick={() => void saveNote()}>Запиши бележката</Button>
                  </div>
                </div>
              )
            )}
            {problem && <Note tone="danger" small>{problem}</Note>}
            {zStep || (
              <Button variant={result.difference === 0 ? 'default' : 'outline'} className="h-11 w-full" onClick={onClose}>Готово</Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The last step in a store with a касов апарат: the Z report, right where the count ended. */
function ZStep({ busy, done, error, onRun, onClose }: { busy: boolean; done: boolean; error: string | null; onRun: () => void; onClose: () => void }) {
  if (done) {
    return (
      <div className="space-y-3" data-testid="close-z-done">
        <Note tone="success">Z отчетът е отпечатан. Денят е приключен.</Note>
        <Button className="h-11 w-full" onClick={onClose}>Готово</Button>
      </div>
    )
  }
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid="close-z">
      <p className="text-sm"><b>Последна стъпка:</b> Z отчетът приключва деня в касовия апарат. Пуснете го след последната продажба.</p>
      {error && <Note tone="danger" small>{error}</Note>}
      <Button className="h-12 w-full text-base" disabled={busy} onClick={onRun} data-testid="close-z-run">
        {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Печата се…</> : error ? 'Опитай пак Z отчета' : 'Пусни Z отчет'}
      </Button>
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

function MoneyInput({ value, onChange, testId, big, autoFocus }: { value: string; onChange: (v: string) => void; testId: string; big?: boolean; autoFocus?: boolean }) {
  return (
    <div className="relative">
      <input
        type="text"
        inputMode="decimal"
        autoFocus={autoFocus}
        data-testid={testId}
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={e => e.currentTarget.select()}
        className={cn('w-full rounded-md border bg-white pr-8 pl-3 tabular-nums focus:border-primary focus:outline-none', big ? 'h-14 text-2xl font-bold' : 'h-11 text-base')}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground">€</span>
    </div>
  )
}

/** Green when it matches, red when money is missing, amber when there is more. */
export function ResultBox({ diff, text, label, small }: { diff: number; text: string; label: string; small?: boolean }) {
  const look = diff === 0
    ? 'border-emerald-400 bg-emerald-50 text-emerald-900'
    : diff < 0 ? 'border-red-400 bg-red-50 text-red-900' : 'border-amber-400 bg-amber-50 text-amber-900'
  return (
    <div className={cn('rounded-xl border-2 p-3', look)} data-testid="close-diff">
      <p className="text-sm">{label}</p>
      <p className={cn('font-extrabold tabular-nums', small ? 'text-xl' : 'text-3xl')}>{diff === 0 ? `${text} ✓` : text}</p>
    </div>
  )
}

