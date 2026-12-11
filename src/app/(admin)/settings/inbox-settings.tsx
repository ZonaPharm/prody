'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Loader2, Plug, Plus, Save, Trash2, X } from 'lucide-react'
import { Empty, Hint, Meta, Note } from '@/components/ui/text'
import { SupplierSelect, type SupplierOption } from '@/components/deliveries/supplier-select'
import type { PublicInboxSettings } from '@/lib/inbox/settings'
import { sofiaDateTime } from '@/lib/date-utils'

type Sender = { email: string; supplier_id: string | null }

/**
 * Настройки → Входящ мейл: the mailbox Prody reads for documents (IMAP), the
 * known senders, and the senders that were skipped. The password is typed here
 * and never shown again.
 */
export function InboxSettings() {
  const [s, setS] = useState<PublicInboxSettings | null>(null)
  const [senders, setSenders] = useState<Sender[]>([])
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([])
  const [pass, setPass] = useState('')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'sender'>('')
  const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'info'; text: string } | null>(null)
  const [newEmail, setNewEmail] = useState('')
  const [newSupplier, setNewSupplier] = useState<string | null>(null)
  const [ownSuggest, setOwnSuggest] = useState<{ name: string; eik: string }[]>([])

  const load = useCallback(async () => {
    const res = await fetch('/api/inbox/settings')
    const data = await res.json()
    if (!res.ok) { setMsg({ tone: 'danger', text: data.error || 'Настройките не се заредиха' }); return }
    setS(data.settings)
    setSenders(data.senders)
    setSuppliers(data.suppliers)
    setOwnSuggest(data.own_suggestions ?? [])
  }, [])
  useEffect(() => { load() }, [load])

  const change = (patch: Partial<PublicInboxSettings>) => { setS(v => (v ? { ...v, ...patch } : v)); setDirty(true) }

  async function save() {
    if (!s) return
    setBusy('save'); setMsg(null)
    try {
      const res = await fetch('/api/inbox/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...s, imap_pass: pass }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setS(data.settings); setPass(''); setDirty(false)
      setMsg({ tone: 'success', text: 'Запазено.' })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message || 'Не се запази' })
    }
    setBusy('')
  }

  async function test() {
    setBusy('test'); setMsg(null)
    try {
      const res = await fetch('/api/inbox/settings/test', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setMsg({ tone: 'success', text: `Връзката е наред: в папка „${s?.folder}“ има ${data.messages} писма. Нищо не е прочетено.` })
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message || 'Няма връзка' })
    }
    setBusy('')
  }

  async function addSender(email: string, supplierId: string | null) {
    setBusy('sender'); setMsg(null)
    try {
      const res = await fetch('/api/inbox/senders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, supplier_id: supplierId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error)
      setNewEmail(''); setNewSupplier(null)
      setMsg({ tone: 'success', text: `${email} е добавен. Писмата му от последните 14 дни се взимат сега; виждат се в Доставки → Входящи след минута.` })
      await load()
    } catch (e: any) {
      setMsg({ tone: 'danger', text: e.message || 'Не се добави' })
    }
    setBusy('')
  }

  async function removeSender(email: string) {
    setBusy('sender')
    await fetch(`/api/inbox/senders?email=${encodeURIComponent(email)}`, { method: 'DELETE' })
    await load()
    setBusy('')
  }

  if (!s) return <div className="py-8 text-center text-sm text-slate-500"><Loader2 className="mr-2 inline h-4 w-4 animate-spin" />Зареждане…</div>

  const supplierName = (id: string | null) => suppliers.find(x => x.id === id)?.name ?? 'без доставчик'

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader><CardTitle>Входящ мейл за документи</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <Hint>
            Prody проверява тази поща на всеки 15 минути и чете фактурите, стоковите и протоколите.
            Те се появяват в <Link href="/deliveries/inbox" className="underline">Доставки → Входящи</Link>. Доставка се прави само с бутон от човек.
          </Hint>

          <label className="flex items-center gap-2 text-sm font-medium">
            <Checkbox checked={s.enabled} onCheckedChange={v => change({ enabled: v === true })} />
            Включено: проверявай пощата на всеки 15 минути
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="inbox-address">Адрес на пощата</Label>
              <Input id="inbox-address" value={s.address} placeholder="dokumenti@zonapharm.com" onChange={e => change({ address: e.target.value })} />
              <Meta>Само за показване: на кой адрес доставчиците пращат документите.</Meta>
            </div>
            <div className="space-y-1">
              <Label htmlFor="inbox-user">Потребител (обикновено целият адрес)</Label>
              <Input id="inbox-user" value={s.imap_user} autoComplete="off" placeholder="dokumenti@zonapharm.com" onChange={e => change({ imap_user: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="inbox-pass">Парола</Label>
              <Input id="inbox-pass" type="password" autoComplete="new-password" value={pass}
                placeholder={s.imap_pass_set ? '•••••••• (запазена; въведете нова, за да я смените)' : 'паролата на пощата'}
                onChange={e => { setPass(e.target.value); setDirty(true) }} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="inbox-host">Сървър за входяща поща (IMAP)</Label>
              <Input id="inbox-host" value={s.imap_host} placeholder="zonapharm.com" onChange={e => change({ imap_host: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="inbox-port">Порт</Label>
                <Input id="inbox-port" inputMode="numeric" value={String(s.imap_port)} onChange={e => change({ imap_port: Number(e.target.value.replace(/\D/g, '')) || 0 })} />
              </div>
              <label className="mt-6 flex items-center gap-2 text-sm">
                <Checkbox checked={s.imap_secure} onCheckedChange={v => change({ imap_secure: v === true })} />SSL
              </label>
            </div>
            <div className="space-y-1">
              <Label htmlFor="inbox-folder">Папка</Label>
              <Input id="inbox-folder" value={s.folder} placeholder="INBOX" onChange={e => change({ folder: e.target.value })} />
            </div>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={s.only_known} onCheckedChange={v => change({ only_known: v === true })} />
            <span>
              <span className="font-medium">Само писма от познати податели</span> (списъка по-долу).
              <Meta as="span" className="block">Без отметка се взима всяко писмо и прикачените му документи отиват към AI. С отметка другите писма не се отварят и не се пазят (за лична поща).</Meta>
            </span>
          </label>

          <div className="space-y-2 rounded-md border bg-slate-50 p-3" data-testid="own-companies">
            <div>
              <div className="text-sm font-medium">Нашите фирми</div>
              <Meta>По тях Prody разбира посоката на документа: ако наша фирма купува, това е доставка; ако наша фирма продава или предава, документът е изходящ и от него не се прави доставка.</Meta>
            </div>
            {s.own_companies.map((o, i) => (
              <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem_auto]">
                <Input aria-label="Име на фирмата" placeholder="Име, напр. Зона Фарма ЕООД" value={o.name}
                  onChange={e => change({ own_companies: s.own_companies.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                <Input aria-label="ЕИК" placeholder="ЕИК" inputMode="numeric" value={o.eik ?? ''}
                  onChange={e => change({ own_companies: s.own_companies.map((x, j) => (j === i ? { ...x, eik: e.target.value } : x)) })} />
                <Button variant="ghost" size="sm" aria-label="Махни фирмата" onClick={() => change({ own_companies: s.own_companies.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => change({ own_companies: [...s.own_companies, { name: '', eik: '' }] })}>
                <Plus className="mr-1.5 h-4 w-4" />Добави фирма
              </Button>
              {ownSuggest.filter(o => !s.own_companies.some(x => x.eik === o.eik)).map(o => (
                <Button key={o.eik} variant="outline" size="sm" onClick={() => change({ own_companies: [...s.own_companies, o] })}>
                  <Plus className="mr-1.5 h-4 w-4" />{o.name}, {o.eik}
                </Button>
              ))}
            </div>
            {ownSuggest.some(o => !s.own_companies.some(x => x.eik === o.eik)) && <Meta>Предложенията са от прочетените документи, където фирмата прилича на „Зона Фарм“.</Meta>}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={save} disabled={busy !== '' || !dirty}>
              {busy === 'save' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}Запази
            </Button>
            <Button variant="outline" onClick={test} disabled={busy !== '' || dirty || !s.imap_pass_set}>
              {busy === 'test' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plug className="mr-2 h-4 w-4" />}Провери връзката
            </Button>
            {dirty && <Meta as="span">Има незапазени промени.</Meta>}
          </div>

          {s.last_check_at && (
            <Meta>
              Последна проверка: {sofiaDateTime(s.last_check_at)}{' '}
              {s.last_check_ok ? '— наред.' : <span className="text-red-700">— {s.last_check_error}</span>}
            </Meta>
          )}
          {msg && <Note tone={msg.tone}>{msg.text}</Note>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Познати податели</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Meta>{s.only_known ? 'Само писмата от тези адреси се взимат. ' : ''}До всеки адрес изберете доставчика: така документът се познава по-лесно.</Meta>
          {senders.length === 0 ? <Empty>Още няма познати податели. Добавете адреса, от който доставчикът праща фактурите.</Empty> : (
            <ul className="divide-y rounded-md border">
              {senders.map(x => (
                <li key={x.email} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                  <span className="min-w-0 break-all"><span className="font-medium">{x.email}</span> <Meta as="span">· {supplierName(x.supplier_id)}</Meta></span>
                  <Button size="sm" variant="ghost" onClick={() => removeSender(x.email)} disabled={busy !== ''} aria-label={`Махни ${x.email}`}><X className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input value={newEmail} placeholder="fakturi@dostavchik.bg" onChange={e => setNewEmail(e.target.value)} aria-label="Имейл на подателя" />
            <SupplierSelect value={newSupplier} suppliers={suppliers} onChange={setNewSupplier}
              onCreated={x => setSuppliers(list => [...list, x])} />
            <Button onClick={() => addSender(newEmail.trim().toLowerCase(), newSupplier)} disabled={busy !== '' || !newEmail.includes('@')}>
              <Plus className="mr-2 h-4 w-4" />Добави
            </Button>
          </div>
        </CardContent>
      </Card>

      {s.only_known && (
        <Card>
          <CardHeader><CardTitle>Пропуснати податели</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Meta>Писма от тези адреси не са взети (виждат се само адресите). Ако някой е доставчик, добавете го: писмата му от последните 14 дни ще влязат.</Meta>
            {s.skipped_senders.length === 0 ? <Empty>Няма пропуснати податели.</Empty> : (
              <ul className="divide-y rounded-md border">
                {s.skipped_senders.map(x => (
                  <SkippedRow key={x.email} email={x.email} count={x.count} lastAt={x.last_at} suppliers={suppliers}
                    onSupplierCreated={sup => setSuppliers(list => [...list, sup])}
                    onAdd={sup => addSender(x.email, sup)} disabled={busy !== ''} />
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

function SkippedRow({ email, count, lastAt, suppliers, onAdd, onSupplierCreated, disabled }: {
  email: string; count: number; lastAt: string; suppliers: SupplierOption[]
  onAdd: (supplierId: string | null) => void; onSupplierCreated: (s: SupplierOption) => void; disabled: boolean
}) {
  const [supplier, setSupplier] = useState<string | null>(null)
  return (
    <li className="grid grid-cols-1 gap-2 px-3 py-2 text-sm sm:grid-cols-[1fr_14rem_auto] sm:items-center">
      <span className="min-w-0 break-all"><span className="font-medium">{email}</span> <Meta as="span">· {count} {count === 1 ? 'писмо' : 'писма'}, последно {sofiaDateTime(lastAt)}</Meta></span>
      <SupplierSelect value={supplier} suppliers={suppliers} onChange={setSupplier} onCreated={onSupplierCreated} />
      <Button size="sm" variant="outline" onClick={() => onAdd(supplier)} disabled={disabled}><Plus className="mr-1 h-4 w-4" />Добави</Button>
    </li>
  )
}
