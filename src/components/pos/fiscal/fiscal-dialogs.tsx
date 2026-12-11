'use client'

import { Loader2, Printer } from 'lucide-react'
import { ChangeBanner } from '../change-banner'
import type { ChangeShown } from '@/lib/pos/change'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Hint, Note } from '@/components/ui/text'
import type { QueuedSale } from '@/lib/fiscal/queue'

/**
 * What the seller sees while the receipt prints and when it does not. One step at
 * a time, with the next thing to do: try again, or tell us whether it came out.
 */

export type PrintState =
  | { phase: 'idle' }
  | { phase: 'printing'; total: number; onTerminal?: boolean; change?: ChangeShown }
  | { phase: 'refused'; error: string }
  | { phase: 'unreachable'; error: string }
  | { phase: 'no-numbers'; error: string }
  | { phase: 'unknown'; error: string; pending: QueuedSale }

export function PrintDialog({ state, onRetry, onCancel, onPrinted, onNotPrinted }: {
  state: PrintState
  /** Print again (a new sale number; nothing was recorded). */
  onRetry: () => void
  /** Leave the cart as it is, no receipt. */
  onCancel: () => void
  /** After a lost answer: the receipt came out. */
  onPrinted: (pending: QueuedSale) => void
  /** After a lost answer: it did not come out. */
  onNotPrinted: () => void
}) {
  const open = state.phase !== 'idle'
  return (
    <Dialog open={open} onOpenChange={o => { if (!o && state.phase !== 'printing' && state.phase !== 'unknown') onCancel() }}>
      <DialogContent className="sm:max-w-md" data-testid="fiscal-dialog"
        onInteractOutside={e => { if (state.phase === 'printing' || state.phase === 'unknown') e.preventDefault() }}>
        {state.phase === 'printing' && (
          <>
            <DialogHeader><DialogTitle>{state.onTerminal ? 'Плащане на терминала…' : 'Печата бона…'}</DialogTitle></DialogHeader>
            <div className="flex items-center gap-3 py-4 text-slate-700" data-testid={state.onTerminal ? 'fiscal-on-terminal' : undefined}>
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
              {state.onTerminal
                ? <span>Сума <b className="tabular-nums">{state.total.toFixed(2)} €</b> е на терминала. Клиентът да плати с картата; бонът излиза, щом плащането мине.</span>
                : <span>Сума <b className="tabular-nums">{state.total.toFixed(2)} €</b>. Изчакайте касовия апарат.</span>}
            </div>
            {/* The change is known already: the seller counts it while the receipt prints. */}
            {state.change && <ChangeBanner shown={state.change} className="shadow-none" />}
          </>
        )}

        {state.phase === 'refused' && (
          <>
            <DialogHeader><DialogTitle>Касовият апарат не отпечата бона</DialogTitle></DialogHeader>
            <Note tone="danger">{state.error}</Note>
            <Hint>Проверете хартията и капака на апарата, после натиснете „Опитай пак“. Ако не мина плащането с карта, клиентът може да опита пак или да плати в брой. Продажбата не е записана.</Hint>
            <Buttons onRetry={onRetry} onCancel={onCancel} />
          </>
        )}

        {state.phase === 'unreachable' && (
          <>
            <DialogHeader><DialogTitle>Няма връзка с касовия апарат</DialogTitle></DialogHeader>
            <Note tone="danger">{state.error}</Note>
            <Hint>
              Проверете дали апаратът е включен и дали програмата <b>ErpNet.FP</b> работи на този компютър
              (иконката долу вдясно). После „Опитай пак“. Продажбата не е записана, бон не е излязъл.
            </Hint>
            <Buttons onRetry={onRetry} onCancel={onCancel} />
          </>
        )}

        {state.phase === 'no-numbers' && (
          <>
            <DialogHeader><DialogTitle>Няма номера за бонове</DialogTitle></DialogHeader>
            <Note tone="warn">{state.error}</Note>
            <Buttons onRetry={onRetry} onCancel={onCancel} />
          </>
        )}

        {state.phase === 'unknown' && (
          <>
            <DialogHeader><DialogTitle>Излезе ли бонът?</DialogTitle></DialogHeader>
            <Note tone="warn">Касовият апарат не върна отговор. Погледнете апарата.</Note>
            <p className="text-sm text-slate-700">
              Ако бонът на <b className="tabular-nums">{state.pending.total.toFixed(2)} €</b> е излязъл, натиснете „Да“ и продажбата се записва.
              Ако не е, натиснете „Не“ и опитайте пак.
            </p>
            <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
              <Button className="h-12 sm:flex-1" data-testid="fiscal-printed-yes" onClick={() => onPrinted(state.pending)}>
                <Printer className="mr-2 h-4 w-4" /> Да, излезе
              </Button>
              <Button variant="outline" className="h-12 sm:flex-1" data-testid="fiscal-printed-no" onClick={onNotPrinted}>
                Не, няма бон
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Buttons({ onRetry, onCancel }: { onRetry: () => void; onCancel: () => void }) {
  return (
    <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
      <Button className="h-12 sm:flex-1" data-testid="fiscal-retry" onClick={onRetry}>Опитай пак</Button>
      <Button variant="outline" className="h-12 sm:flex-1" data-testid="fiscal-cancel" onClick={onCancel}>Затвори</Button>
    </div>
  )
}
