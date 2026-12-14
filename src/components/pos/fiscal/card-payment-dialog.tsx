'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Hint, Note } from '@/components/ui/text'
import { sofiaToday } from '@/lib/date-utils'
import { cardSlipLines } from '@/lib/fiscal/bluepad'
import { euroBg } from '@/lib/pos/change'
import {
  chooseTerminalPort, payOnTerminal, savedTerminalPort, serialSupported, TerminalError,
  type SerialPortLike,
} from './card-terminal'

/**
 * „Карта“ with a касов апарат whose card terminal is not wired to it. With the
 * terminal linked on this computer (Web Serial), the till sends the amount itself and
 * prints the receipt once the terminal says "approved"; otherwise the seller charges
 * the terminal by hand and then presses „Платено, печатай бон“.
 *
 * `manual` („Карти на ръка“ in Настройки → Касови апарати, Ботев): always by hand.
 * No terminal is looked for or offered, the sum is shown large to type on the bank
 * terminal, and the receipt waits for the seller (Владимир, 14.12.2026).
 */

type Phase =
  | { kind: 'looking' }
  | { kind: 'manual'; note?: string }
  | { kind: 'paying' }
  | { kind: 'declined'; text: string }
  | { kind: 'unknown'; text: string }
  | { kind: 'error'; text: string }

function today() {
  const [y, m, d] = sofiaToday().split('-').map(Number)
  return { year: y, month: m, day: d }
}

export function CardPaymentDialog({ amount, manual = false, onClose, onPaid }: {
  /** € to charge; null = closed. */
  amount: number | null
  /** The store types card payments on the bank terminal by hand („Карти на ръка“). */
  manual?: boolean
  onClose: () => void
  /** The money is taken: print the receipt (with the terminal's slip, when the till charged it) and record the sale. */
  onPaid: (slip?: string[]) => void
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'looking' })
  const port = useRef<SerialPortLike | null>(null)
  const busy = useRef(false)
  const open = amount !== null

  async function pay(p: SerialPortLike) {
    if (busy.current || amount === null) return
    busy.current = true
    setPhase({ kind: 'paying' })
    try {
      const out = await payOnTerminal(p, amount, { date: today() })
      if (out.status === 'approved') { onPaid(cardSlipLines(out.result, out.receipt, { now: new Date() })); return }
      if (out.status === 'declined') {
        setPhase({ kind: 'declined', text: out.result.code ? `Терминалът върна код ${out.result.code}.` : 'Терминалът не одобри плащането.' })
      } else {
        setPhase({ kind: 'unknown', text: out.error })
      }
    } catch (e) {
      setPhase({ kind: 'error', text: e instanceof TerminalError ? e.message : 'Няма връзка с терминала.' })
    } finally {
      busy.current = false
    }
  }

  // On opening: a terminal linked on this computer is charged right away.
  useEffect(() => {
    if (!open) return
    let cancelled = false
    void (async () => {
      // „Карти на ръка“: no terminal is looked for, the seller types the sum.
      const p = !manual && serialSupported() ? await savedTerminalPort().catch(() => null) : null
      if (cancelled) return
      port.current = p
      if (p) void pay(p)
      else setPhase({ kind: 'manual' })
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, manual])

  async function link() {
    try {
      const p = await chooseTerminalPort()
      port.current = p
      void pay(p)
    } catch (e) {
      setPhase({ kind: 'manual', note: e instanceof TerminalError ? e.message : undefined })
    }
  }

  const money = <b className="tabular-nums">{(amount ?? 0).toFixed(2)} €</b>
  const cancel = (
    <Button variant="ghost" className="h-11 sm:flex-1" onClick={onClose}>Отказ</Button>
  )

  return (
    <Dialog open={open} onOpenChange={o => { if (!o && phase.kind !== 'paying') onClose() }}>
      <DialogContent className="sm:max-w-md" data-testid="card-first"
        onInteractOutside={e => { if (phase.kind === 'paying') e.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{phase.kind === 'manual' || phase.kind === 'looking' ? 'Плащане с карта: първо на терминала' : 'Плащане с карта'}</DialogTitle>
        </DialogHeader>

        {phase.kind === 'looking' && <Loader2 className="mx-auto h-6 w-6 animate-spin" />}

        {phase.kind === 'manual' && (
          <>
            <div className="rounded-lg border-2 border-sky-300 bg-sky-50 px-4 py-3 text-center" data-testid="card-manual-sum">
              <p className="text-base font-medium text-sky-900">Въведете в банковия терминал</p>
              <p className="mt-1 text-4xl font-bold tabular-nums text-slate-900">{euroBg(amount ?? 0)}</p>
            </div>
            <p className="text-base">
              След като терминалът отпечата бележка за <b>успешно плащане</b>, натиснете <b>„Платено, печатай бон“</b>.
            </p>
            {phase.note && <Note tone="warn" small>{phase.note}</Note>}
            <div className="flex flex-col gap-2 pt-1 sm:flex-row-reverse">
              <Button className="h-12 text-base sm:flex-1" data-testid="card-paid" onClick={() => onPaid()}>Платено, печатай бон</Button>
              {cancel}
            </div>
            <Hint small>Плащането не мина? Натиснете „Отказ“: бон не излиза и продажбата не се записва.</Hint>
            {!manual && serialSupported() && (
              <Hint small>
                Терминалът е с кабел към този компютър?{' '}
                <button type="button" className="font-medium underline" data-testid="card-link" onClick={() => void link()}>
                  Свържете го веднъж
                </button>
                {' '}и сумата ще отива на терминала сама. Мистрал трябва да е затворен.
              </Hint>
            )}
          </>
        )}

        {phase.kind === 'paying' && (
          <div className="space-y-3" data-testid="card-paying">
            <div className="flex items-center gap-3">
              <Loader2 className="h-6 w-6 shrink-0 animate-spin" />
              <p className="text-sm">Изпратихме {money} на терминала. Клиентът плаща с карта…</p>
            </div>
            <Hint small>Бонът излиза сам, щом плащането мине. За отказ натиснете червения бутон на терминала.</Hint>
          </div>
        )}

        {phase.kind === 'declined' && (
          <>
            <Note tone="danger">Плащането не мина. {phase.text}</Note>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
              <Button className="h-11 sm:flex-1" onClick={() => port.current && void pay(port.current)}>Опитай пак</Button>
              {cancel}
            </div>
            <Hint small>Ако терминалът все пак е отпечатал бележка за успешно плащане: {' '}
              <button type="button" className="font-medium underline" onClick={() => onPaid()}>печатай бона</button>.
            </Hint>
          </>
        )}

        {phase.kind === 'unknown' && (
          <>
            <Note tone="warn">{phase.text} Погледнете терминала: мина ли плащането на {money}?</Note>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
              <Button className="h-11 sm:flex-1" onClick={() => onPaid()}>Мина, печатай бон</Button>
              <Button variant="outline" className="h-11 sm:flex-1" onClick={onClose}>Не мина</Button>
            </div>
            <Hint small>Не пускайте плащането пак, докато не сте сигурни, че първото не е минало.</Hint>
          </>
        )}

        {phase.kind === 'error' && (
          <>
            <Note tone="danger">{phase.text}</Note>
            <p className="text-sm">Сумата не е изпратена на терминала. Нищо не е платено.</p>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
              <Button className="h-11 sm:flex-1" onClick={() => port.current ? void pay(port.current) : void link()}>Опитай пак</Button>
              <Button variant="outline" className="h-11 sm:flex-1" onClick={() => setPhase({ kind: 'manual' })}>Ще въведа сумата на ръка</Button>
            </div>
            {cancel}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
