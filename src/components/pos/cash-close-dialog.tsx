'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Note } from '@/components/ui/text'
import { parseCash } from '@/lib/pos/cash-close'
import { euroBg } from '@/lib/pos/change'
import { sofiaTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'

type Info = {
  day: string
  has_device: boolean
  opening: number | null
  device_money: { deposits: number; withdrawals: number } | null
  counts_today: number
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
 * „Затвори касата“: the seller counts the drawer at the end of the day, types the
 * sum (and the card terminal's day total if they have it) and only then sees
 * whether it matches. Prody never shows the expected sum first: a blind count.
 * A difference asks for a short reason; counting again is always possible and
 * every count is kept for the CEO (src/lib/pos/cash-close.ts).
 */
export function CashCloseDialog({ open, onClose, storeId, storeName, onCounted }: {
  open: boolean
  onClose: () => void
  storeId: string
  storeName: string
  /** Opened from „Z отчет“: after the count the seller goes on to the Z report. */
  onCounted?: () => void
}) {
  const [info, setInfo] = useState<Info | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [counted, setCounted] = useState('')
  const [opening, setOpening] = useState('')
  const [withdrawn, setWithdrawn] = useState('')
  const [cardTerminal, setCardTerminal] = useState('')
  const [left, setLeft] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const [note, setNote] = useState('')
  const [noteSaved, setNoteSaved] = useState(false)

  useEffect(() => {
    if (!open) return
    let gone = false
    // Fresh every time the window opens: another seller may have counted meanwhile.
    /* eslint-disable react-hooks/set-state-in-effect */
    setInfo(null); setLoadError(null); setResult(null); setProblem(null)
    setCounted(''); setWithdrawn(''); setCardTerminal(''); setNote(''); setNoteSaved(false)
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
      })
      .catch(e => { if (!gone) setLoadError(e instanceof Error ? e.message : 'Няма връзка') })
    return () => { gone = true }
  }, [open, storeId])

  const save = async () => {
    if (!info) return
    const c = parseCash(counted)
    if (c === null) { setProblem('Напишете колко пари преброихте, например 245,50'); return }
    const o = info.has_device ? 0 : (opening.trim() === '' ? 0 : parseCash(opening))
    if (o === null) { setProblem('Проверете разменните сутринта'); return }
    const w = withdrawn.trim() === '' ? 0 : parseCash(withdrawn)
    if (w === null) { setProblem('Проверете изнесените пари'); return }
    const t = cardTerminal.trim() === '' ? null : parseCash(cardTerminal)
    if (cardTerminal.trim() !== '' && t === null) { setProblem('Проверете сумата от терминала'); return }
    const l = left.trim() === '' ? 0 : parseCash(left)
    if (l === null) { setProblem('Проверете колко оставяте за утре'); return }
    if (l > c) { setProblem('Не може да оставите повече, отколкото сте преброили'); return }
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

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose() }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md" data-testid="cash-close">
        <DialogHeader>
          <DialogTitle>Затваряне на касата · {storeName}</DialogTitle>
        </DialogHeader>

        {loadError && <Note tone="danger">{loadError}</Note>}
        {!info && !loadError && <p className="py-6 text-center text-sm text-muted-foreground">Зареждане…</p>}

        {info && !result && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save() }}>
            {onCounted && (
              <Note tone="warn" small>Преди Z отчета пребройте парите в касата. Така веднага се вижда дали липсва нещо.</Note>
            )}
            {info.last && (
              <Note tone="info" small>
                Днес касата е броена {info.counts_today === 1 ? 'веднъж' : `${info.counts_today} пъти`}; последно в {sofiaTime(info.last.created_at)}: <b>{info.last.difference_text}</b>. Можете да преброите пак.
              </Note>
            )}

            <Field label="Колко пари преброихте в касата?" hint="Всички пари в брой в касата сега, с разменните.">
              <MoneyInput value={counted} onChange={setCounted} testId="close-counted" big autoFocus />
            </Field>

            {info.has_device ? (
              <Hint small>
                Касовият апарат отчита внесените и изнесените пари сам: днес внесени {euroBg(info.device_money?.deposits ?? 0)}, изнесени {euroBg(info.device_money?.withdrawals ?? 0)}.
                Сутрешните разменни се внасят с „Внеси“ от менюто „Касов апарат“.
              </Hint>
            ) : (
              <>
                <Field label="Разменни сутринта" hint={info.opening == null ? 'Колко пари имаше в касата, когато отворихте. Следващите дни Prody ги взема от „Оставям за утре“.' : 'Колкото оставихте за утре при последното затваряне. Променете, ако е било друго.'}>
                  <MoneyInput value={opening} onChange={setOpening} testId="close-opening" />
                </Field>
                <Field label="Изнесени пари през деня" hint="Взети от касата за офиса, банката или разход. Празно = нищо.">
                  <MoneyInput value={withdrawn} onChange={setWithdrawn} testId="close-withdrawn" />
                </Field>
              </>
            )}

            <Field label="Карта: сумата от отчета на терминала" hint="Ако сте пуснали отчета за деня на картовия терминал. Иначе оставете празно.">
              <MoneyInput value={cardTerminal} onChange={setCardTerminal} testId="close-card" />
            </Field>

            <Field label="Оставям в касата за утре (разменни)" hint="Останалото се предава.">
              <MoneyInput value={left} onChange={setLeft} testId="close-left" />
            </Field>

            {problem && <Note tone="danger" small>{problem}</Note>}
            <Button type="submit" className="h-12 w-full text-base" disabled={saving} data-testid="close-save">
              {saving ? 'Записване…' : 'Провери и запиши'}
            </Button>
          </form>
        )}

        {result && (
          <div className="space-y-4" data-testid="close-result">
            <ResultBox diff={result.difference} text={result.difference_text} label="Пари в брой" />
            {result.card_difference != null && result.card_difference_text && (
              <ResultBox diff={result.card_difference} text={result.card_difference_text} label="Карта спрямо терминала" small />
            )}
            <p className="text-base">Предавате: <b className="tabular-nums">{euroBg(result.handed_over)}</b></p>

            {(result.difference !== 0 || (result.card_difference ?? 0) !== 0) && (
              noteSaved ? (
                <Note tone="success" small>Бележката е записана.</Note>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Защо има разлика? (кратко, за управителя)</p>
                  <Textarea value={note} onChange={e => setNote(e.target.value)} maxLength={500} rows={2} data-testid="close-note" placeholder="напр. ресто 5 € от вчера, бон на стойност…" />
                  <Hint small>Ако може да е грешка в броенето, по-добре „Преброй пак“.</Hint>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Button variant="outline" className="h-11 sm:flex-1" onClick={() => { setResult(null); setProblem(null) }}>Преброй пак</Button>
                    <Button className="h-11 sm:flex-1" disabled={saving || !note.trim()} onClick={() => void saveNote()}>Запиши бележката</Button>
                  </div>
                </div>
              )
            )}
            {problem && <Note tone="danger" small>{problem}</Note>}
            {onCounted ? (
              <Button className="h-12 w-full text-base" onClick={onCounted} data-testid="close-to-z">Към Z отчета</Button>
            ) : (
              <Button variant={result.difference === 0 ? 'default' : 'outline'} className="h-11 w-full" onClick={onClose}>Готово</Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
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

