'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { SectionTitle, Hint, Note, Meta } from '@/components/ui/text'
import { DISCORD_KINDS, type DiscordKind } from '@/lib/discord/format'

type Flags = Record<`send_${DiscordKind}`, boolean>

interface View extends Flags {
  ready: boolean
  webhook_set: boolean
  webhook_masked: string | null
}

type Message = { tone: 'success' | 'danger'; text: string } | null

/**
 * Настройки → Известия: where the alerts go in Discord and which ones.
 * Стъпки: адрес → проба → отметки. The ticks save on their own.
 */
export function DiscordSettings() {
  const [view, setView] = useState<View | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState<'save' | 'test' | 'flags' | 'remove' | null>(null)
  const [message, setMessage] = useState<Message>(null)

  useEffect(() => {
    fetch('/api/discord/settings')
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((d: View) => { setView(d); setEditing(!d.webhook_set) })
      .catch(() => setLoadFailed(true))
  }, [])

  function flagsOf(v: View): Flags {
    return { send_errors: v.send_errors, send_backup: v.send_backup, send_integrity: v.send_integrity, send_daily_ok: v.send_daily_ok, send_ai: v.send_ai }
  }

  async function put(body: Record<string, unknown>, what: 'save' | 'flags' | 'remove'): Promise<boolean> {
    if (!view) return false
    setBusy(what)
    setMessage(null)
    try {
      const res = await fetch('/api/discord/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...flagsOf(view), ...body }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage({ tone: 'danger', text: data.error || 'Не можа да се запише' })
        return false
      }
      setView(data)
      return true
    } catch {
      setMessage({ tone: 'danger', text: 'Няма връзка. Опитайте пак.' })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function saveUrl() {
    if (await put({ webhook_url: url.trim() }, 'save')) {
      setEditing(false)
      setUrl('')
      setMessage({ tone: 'success', text: 'Адресът е запазен. Натиснете „Изпрати проба“, за да проверите.' })
    }
  }

  async function removeUrl() {
    if (await put({ webhook_url: null }, 'remove')) {
      setEditing(true)
      setMessage({ tone: 'success', text: 'Адресът е махнат. Към Discord няма да тръгват известия.' })
    }
  }

  async function test() {
    setBusy('test')
    setMessage(null)
    try {
      const typed = editing && url.trim() ? { webhook_url: url.trim() } : {}
      const res = await fetch('/api/discord/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(typed),
      })
      const data = await res.json().catch(() => ({}))
      setMessage(res.ok
        ? { tone: 'success', text: 'Пробата е изпратена. Вижте канала в Discord.' }
        : { tone: 'danger', text: data.error || 'Пробата не мина.' })
    } catch {
      setMessage({ tone: 'danger', text: 'Няма връзка. Опитайте пак.' })
    } finally {
      setBusy(null)
    }
  }

  async function toggle(column: keyof Flags, on: boolean) {
    if (!view) return
    const before = view
    setView({ ...view, [column]: on })
    const ok = await put({ [column]: on }, 'flags')
    if (!ok) setView(before)
  }

  if (loadFailed) {
    return <Card><CardContent className="pt-6"><Note tone="danger">Настройките не можаха да се заредят. Презаредете страницата.</Note></CardContent></Card>
  }
  if (!view) {
    return <Card><CardContent className="pt-6"><Meta>Зареждане…</Meta></CardContent></Card>
  }

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <SectionTitle>Известия в Discord</SectionTitle>
        <Hint small>
          Когато нещо в Prody не е наред, идва съобщение в канал в Discord. Отметнете само това, което искате да получавате.
        </Hint>

        {!view.ready && (
          <Note tone="warn" small>Известията още не са включени в базата. Ще заработят след обновяването.</Note>
        )}

        <div className="space-y-2">
          <p className="text-sm font-medium">1. Адрес на канала (webhook)</p>
          {view.webhook_set && !editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 break-all rounded bg-slate-100 px-2 py-1 text-xs">{view.webhook_masked}</code>
              <Button variant="outline" size="sm" onClick={() => { setEditing(true); setMessage(null) }}>Смени</Button>
              <Button variant="ghost" size="sm" disabled={busy !== null} onClick={removeUrl}>Махни</Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <Input
                  value={url}
                  onChange={e => setUrl(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/…"
                  className="min-w-0 flex-1 sm:max-w-lg"
                  aria-label="Адрес на Discord webhook"
                  autoComplete="off"
                />
                <Button onClick={saveUrl} disabled={busy !== null || !url.trim()}>Запази</Button>
                {view.webhook_set && (
                  <Button variant="ghost" onClick={() => { setEditing(false); setUrl('') }}>Откажи</Button>
                )}
              </div>
              <Meta>
                В Discord: канал → „Edit Channel“ → „Integrations“ → „Webhooks“ → „New Webhook“ → „Copy Webhook URL“.
              </Meta>
            </>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">2. Проба</p>
          <Button variant="outline" size="sm" onClick={test} disabled={busy !== null || (!view.webhook_set && !url.trim())}>
            {busy === 'test' ? 'Изпращане…' : 'Изпрати проба'}
          </Button>
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">3. Какво да идва</p>
          {DISCORD_KINDS.map(k => (
            <label key={k.kind} className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm">
              <Checkbox
                checked={view[k.column]}
                disabled={busy !== null || !view.ready}
                onCheckedChange={v => toggle(k.column, v === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">{k.label}</span>
                <span className="block text-muted-foreground">{k.hint}</span>
              </span>
            </label>
          ))}
          {!view.webhook_set && (
            <Meta>Отметките се пазят, но нищо не тръгва, докато няма адрес.</Meta>
          )}
        </div>

        {message && <Note tone={message.tone} small>{message.text}</Note>}
      </CardContent>
    </Card>
  )
}
