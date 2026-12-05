'use client'

import { useState } from 'react'
import { CloudOff, Loader2, Printer, RefreshCw } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import type { TillDevice } from '@/lib/fiscal/server'
import { BridgeError, deviceStatus, runCommand, type DeviceCommand } from '@/lib/fiscal/bridge'
import type { QueuedSale } from '@/lib/fiscal/queue'
import { terminalOnDevice } from '@/lib/fiscal/erpnet'
import { chooseTerminalPort, forgetTerminalPort, hasSavedTerminal, savedTerminalPort, serialSupported, terminalInfo, TerminalError } from './card-terminal'

/**
 * „Касов апарат“ in the till: whether sales are waiting for the internet, and the
 * device's own jobs (X/Z report, money in and out, a duplicate), so the seller does
 * not have to press buttons on the device.
 */

type Fiscal = {
  online: boolean
  waiting: number
  rejected: QueuedSale[]
  numbersLeft: number | null
  sync: () => Promise<void>
  retryRejected: (id: string) => Promise<void>
}

/** The small button in the till's header: green when all is sent, amber while sales wait. */
export function FiscalChip({ fiscal, onClick, className }: { fiscal: Fiscal; onClick: () => void; className?: string }) {
  const problem = fiscal.rejected.length > 0
  const waiting = fiscal.waiting > 0 || !fiscal.online
  return (
    <button type="button" onClick={onClick} data-testid="fiscal-chip"
      className={cn('inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-sm font-medium',
        problem ? 'border-red-300 bg-red-50 text-red-800' : waiting ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-300 bg-emerald-50 text-emerald-800',
        className)}>
      {fiscal.online ? <Printer className="h-4 w-4" /> : <CloudOff className="h-4 w-4" />}
      {problem ? `${fiscal.rejected.length} не са записани`
        : !fiscal.online ? (fiscal.waiting ? `Без интернет · ${fiscal.waiting} чакат` : 'Без интернет')
        : fiscal.waiting ? `${fiscal.waiting} чакат записване` : 'Касов апарат'}
    </button>
  )
}

const COMMAND_TEXT: Record<DeviceCommand, string> = {
  xreport: 'X отчет', zreport: 'Z отчет', deposit: 'Внесени пари', withdraw: 'Изнесени пари', duplicate: 'Дубликат',
}

export function FiscalMenu({ open, onOpenChange, device, fiscal }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  device: TillDevice
  fiscal: Fiscal
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [money, setMoney] = useState<{ kind: 'deposit' | 'withdraw'; amount: string } | null>(null)
  const [confirmZ, setConfirmZ] = useState(false)

  async function log(kind: DeviceCommand, ok: boolean, message: string | null, amount?: number) {
    try {
      await fetch('/api/fiscal/operations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_id: device.id, kind, ok, message, amount: amount ?? null, done_at: new Date().toISOString() }),
      })
    } catch { /* offline: the device has its own record of it */ }
  }

  async function run(kind: DeviceCommand, amount?: number) {
    setBusy(kind)
    setResult(null)
    try {
      const r = await runCommand(device.bridge_url, device.printer_id, kind, amount ? { amount } : {})
      setResult({ ok: r.ok, text: r.ok ? `${COMMAND_TEXT[kind]}: готово${amount ? ` (${amount.toFixed(2)} €)` : ''}` : `${COMMAND_TEXT[kind]}: ${r.error}` })
      void log(kind, r.ok, r.ok ? null : r.error ?? null, amount)
    } catch (e) {
      setResult({ ok: false, text: e instanceof BridgeError ? e.message : 'Няма връзка с касовия апарат' })
    } finally {
      setBusy(null)
      setMoney(null)
      setConfirmZ(false)
    }
  }

  async function check() {
    setBusy('status')
    setResult(null)
    try {
      const r = await deviceStatus(device.bridge_url, device.printer_id)
      setResult({ ok: r.ok, text: r.ok ? `Апаратът е готов${r.deviceDateTime ? `, часът в него е ${r.deviceDateTime.replace('T', ' ').slice(0, 16)}` : ''}` : r.error ?? 'Апаратът не е готов' })
    } catch (e) {
      setResult({ ok: false, text: e instanceof BridgeError ? e.message : 'Няма връзка с касовия апарат' })
    } finally {
      setBusy(null)
    }
  }

  // Card terminal on this computer's COM port (card-terminal.ts): link it once, check it.
  const [linked, setLinked] = useState(() => hasSavedTerminal())
  async function terminal(kind: 'link' | 'check') {
    setBusy(`terminal-${kind}`)
    setResult(null)
    try {
      const port = kind === 'link' ? await chooseTerminalPort() : await savedTerminalPort()
      if (!port) throw new TerminalError('Chrome не намира терминала. Свържете го пак.')
      setLinked(true)
      const info = await terminalInfo(port)
      setResult({ ok: true, text: `Терминалът отговаря: ${info.name || 'терминал'}${info.serial ? ` № ${info.serial}` : ''}. „Карта“ ще праща сумата сама.` })
    } catch (e) {
      setResult({ ok: false, text: e instanceof TerminalError ? e.message : 'Няма връзка с терминала' })
    } finally {
      setBusy(null)
    }
  }

  const amount = money ? Number(money.amount.replace(',', '.')) : 0
  const disabled = busy !== null

  return (
    <Dialog open={open} onOpenChange={o => { if (!busy) { onOpenChange(o); setResult(null); setMoney(null); setConfirmZ(false) } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="fiscal-menu">
        <DialogHeader><DialogTitle>Касов апарат {device.model ? `· ${device.model}` : ''}</DialogTitle></DialogHeader>
        <Meta>№ {device.serial_number}</Meta>

        {!fiscal.online && (
          <Note tone="warn">Няма интернет. Продавайте спокойно: боновете излизат, а продажбите се записват в Prody, когато интернетът се върне.</Note>
        )}
        {fiscal.waiting > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <span><b>{fiscal.waiting}</b> {fiscal.waiting === 1 ? 'продажба чака' : 'продажби чакат'} да се запише в Prody.</span>
            <Button size="sm" variant="outline" className="h-9" disabled={!fiscal.online} onClick={() => void fiscal.sync()}>
              <RefreshCw className="mr-1 h-4 w-4" /> Изпрати сега
            </Button>
          </div>
        )}
        {fiscal.rejected.map(q => (
          <div key={q.sale_group_id} className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900">
            <p><b>Продажба {q.total.toFixed(2)} €</b> от {new Date(q.sold_at).toLocaleString('bg-BG')} не се записа: {q.rejected}</p>
            <p className="text-xs">Бонът е излязъл (УНП {q.fiscal.unp}). Кажете на администратор; после „Изпрати пак“.</p>
            <Button size="sm" variant="outline" className="h-9" onClick={() => void fiscal.retryRejected(q.sale_group_id)}>Изпрати пак</Button>
          </div>
        ))}
        {fiscal.numbersLeft !== null && fiscal.numbersLeft < 10 && (
          <Note tone="warn" small>Остават {fiscal.numbersLeft} номера за бонове. Взимат се сами, когато има интернет.</Note>
        )}

        <SectionTitle className="mt-2">Отчети и пари</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => void run('xreport')}>{busy === 'xreport' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'X отчет'}</Button>
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => setConfirmZ(true)}>Z отчет (край на деня)</Button>
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => setMoney({ kind: 'deposit', amount: '' })}>Внеси пари</Button>
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => setMoney({ kind: 'withdraw', amount: '' })}>Изнеси пари</Button>
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => void run('duplicate')}>{busy === 'duplicate' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Дубликат на последния бон'}</Button>
          <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => void check()}>{busy === 'status' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Провери апарата'}</Button>
        </div>

        {serialSupported() && !terminalOnDevice(device) && (
          <>
            <SectionTitle className="mt-2">Терминал за карти</SectionTitle>
            <Hint small>За терминал с кабел към този компютър (Мистрал трябва да е затворен). Проверката не тегли пари.</Hint>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} data-testid="terminal-link" onClick={() => void terminal('link')}>
                {busy === 'terminal-link' ? <Loader2 className="h-4 w-4 animate-spin" /> : linked ? 'Избери порта пак' : 'Свържи терминала'}
              </Button>
              {linked && (
                <Button variant="outline" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => void terminal('check')}>
                  {busy === 'terminal-check' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Провери терминала'}
                </Button>
              )}
              {linked && (
                <Button variant="ghost" className="h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight" disabled={disabled} onClick={() => { forgetTerminalPort(); setLinked(false); setResult({ ok: true, text: 'Терминалът е откачен от касата. „Карта“ пак пита да платите на ръка.' }) }}>
                  Откачи терминала
                </Button>
              )}
            </div>
          </>
        )}

        {confirmZ && (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm">Z отчетът приключва деня в касовия апарат. Пуска се веднъж, в края на деня, след последната продажба.</p>
            <div className="flex gap-2">
              <Button className="h-11 flex-1" disabled={disabled} onClick={() => void run('zreport')}>{busy === 'zreport' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Пусни Z отчет'}</Button>
              <Button variant="outline" className="h-11" disabled={disabled} onClick={() => setConfirmZ(false)}>Отказ</Button>
            </div>
          </div>
        )}

        {money && (
          <div className="space-y-2 rounded-md border p-3">
            <label className="text-sm font-medium" htmlFor="fiscal-money">{money.kind === 'deposit' ? 'Колко пари внасяте в касата?' : 'Колко пари изнасяте от касата?'}</label>
            <div className="flex gap-2">
              <Input id="fiscal-money" inputMode="decimal" className="h-11 text-base" placeholder="0.00" autoFocus
                value={money.amount} onChange={e => setMoney({ ...money, amount: e.target.value })} />
              <Button className="h-11" disabled={disabled || !(amount > 0)} onClick={() => void run(money.kind, Math.round(amount * 100) / 100)}>
                {busy === money.kind ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Готово'}
              </Button>
            </div>
          </div>
        )}

        {result && <Note tone={result.ok ? 'success' : 'danger'}>{result.text}</Note>}
        <Hint small>Сторно се прави от „Моите продажби“ → „Сторно“, на този компютър.</Hint>
      </DialogContent>
    </Dialog>
  )
}
