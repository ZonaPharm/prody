'use client'

import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Hint, Note } from '@/components/ui/text'
import { chooseTerminalPort, forgetTerminalPort, hasSavedTerminal, lastPayments, savedTerminalPort, serialSupported, terminalInfo, TerminalError, type RememberedPayment } from './card-terminal'

/**
 * Link the card terminal on this computer's COM port (Web Serial) and check it:
 * in the till's „Касов апарат“ menu and in Настройки → Касови апарати. The choice is
 * kept by Chrome for this site on this computer only.
 */
export function TerminalLinkPanel({ compact = false }: { compact?: boolean }) {
  const [ready, setReady] = useState(false)
  const [supported, setSupported] = useState(false)
  const [linked, setLinked] = useState(false)
  const [busy, setBusy] = useState<'link' | 'check' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [last, setLast] = useState<RememberedPayment[]>([])
  const [copied, setCopied] = useState(false)

  // Browser-only facts: read after mount.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(serialSupported())
    setLinked(hasSavedTerminal())
    setLast(lastPayments())
    setReady(true)
  }, [])

  async function run(kind: 'link' | 'check') {
    setBusy(kind)
    setResult(null)
    try {
      const port = kind === 'link' ? await chooseTerminalPort() : await savedTerminalPort()
      if (!port) throw new TerminalError('Chrome не намира терминала. Натиснете „Избери порта пак“.')
      setLinked(true)
      const info = await terminalInfo(port)
      setResult({ ok: true, text: `Терминалът отговаря: ${info.name || 'терминал'}${info.serial ? ` № ${info.serial}` : ''}. „Карта“ в касата ще праща сумата сама.` })
    } catch (e) {
      setResult({ ok: false, text: e instanceof TerminalError ? e.message : 'Няма връзка с терминала' })
    } finally {
      setBusy(null)
    }
  }

  if (!ready) return null
  if (!supported) {
    return <Hint small>Терминал с кабел към компютъра се свързва от Chrome или Edge на компютъра в магазина.</Hint>
  }

  const btn = 'h-auto min-h-12 whitespace-normal px-2 py-2 text-center leading-tight'
  return (
    <div className="space-y-2" data-testid="terminal-link-panel">
      {!compact && <Hint small>За терминал с кабел към ТОЗИ компютър. Затворете Мистрал. Проверката не тегли пари.</Hint>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className={btn} disabled={busy !== null} data-testid="terminal-link" onClick={() => void run('link')}>
          {busy === 'link' ? <Loader2 className="h-4 w-4 animate-spin" /> : linked ? 'Избери порта пак' : 'Свържи терминала'}
        </Button>
        {linked && (
          <Button variant="outline" className={btn} disabled={busy !== null} onClick={() => void run('check')}>
            {busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Провери терминала'}
          </Button>
        )}
        {linked && (
          <Button variant="ghost" className={btn} disabled={busy !== null} onClick={() => {
            forgetTerminalPort()
            setLinked(false)
            setResult({ ok: true, text: 'Терминалът е откачен от касата на този компютър. „Карта“ пак пита да платите на ръка.' })
          }}>
            Откачи терминала
          </Button>
        )}
      </div>
      {result && <Note tone={result.ok ? 'success' : 'danger'} small>{result.text}</Note>}
      {linked && last.length === 0 && (
        <Hint small>Данни от терминала: още няма плащане с карта от тази версия на касата на този компютър.</Hint>
      )}
      {last.length > 0 && (
        <Hint small>
          Данни от терминала за последните {last.length} плащания (за поддръжка, без номер на карта):{' '}
          <button type="button" className="font-medium underline" onClick={() => {
            void navigator.clipboard?.writeText(JSON.stringify(last)).then(() => setCopied(true), () => setCopied(false))
          }}>
            {copied ? 'копирани' : 'копирай'}
          </button>
        </Hint>
      )}
    </div>
  )
}
