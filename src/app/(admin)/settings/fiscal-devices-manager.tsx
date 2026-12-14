'use client'

import { useEffect, useState } from 'react'
import { Loader2, Printer, Search } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { BridgeError, deviceStatus, listPrinters } from '@/lib/fiscal/bridge'
import { isDatecsX, type BridgePrinter } from '@/lib/fiscal/erpnet'
import { TerminalLinkPanel } from '@/components/pos/fiscal/terminal-link'
import { ReceiptTextEditor } from './receipt-text-editor'

interface Store { id: string; name: string; is_active: boolean; is_transit?: boolean }
interface Device {
  id: string
  store_id: string
  printer_id: string
  serial_number: string
  bridge_url: string
  operator: string | null
  operator_password: string | null
  model: string | null
  card_terminal: boolean
  /** „Карти на ръка“; missing before migration 20270107_fiscal_card_manual. */
  card_manual?: boolean | null
  is_active: boolean
  /** Before migration 20261220_receipt_footer: missing. */
  receipt_footer?: string[] | null
  receipt_seller_line?: boolean | null
}

type Form = { bridge_url: string; printer_id: string; serial_number: string; model: string; operator: string; operator_password: string; card_terminal: boolean; card_manual: boolean }
const emptyForm = (): Form => ({ bridge_url: 'http://localhost:8001', printer_id: '', serial_number: '', model: '', operator: '', operator_password: '', card_terminal: false, card_manual: false })

/**
 * Настройки → Касови апарати: which store prints receipts on which device. A store
 * without a device switched on sells as before (no receipt from Prody). The device
 * is found from the store's own computer, where ErpNet.FP runs.
 */
export function FiscalDevicesManager() {
  const [stores, setStores] = useState<Store[]>([])
  const [devices, setDevices] = useState<Device[]>([])
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState<{ storeId: string; deviceId: string | null } | null>(null)
  const [form, setForm] = useState<Form>(emptyForm())
  const [found, setFound] = useState<BridgePrinter[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ ok: boolean; text: string; storeId: string } | null>(null)
  const [textFor, setTextFor] = useState<string | null>(null)

  async function load() {
    const supabase = createClient()
    const { data } = await supabase.from('stores').select('*').eq('is_active', true).order('name')
    setStores(((data as Store[]) || []).filter(s => s.is_transit !== true))
    const res = await fetch('/api/fiscal/devices')
    const j = await res.json().catch(() => [])
    if (!res.ok) { setLoadError(j.error || 'Грешка'); return }
    setLoadError('')
    setDevices(j)
  }
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [])

  function startEdit(storeId: string, device: Device | null) {
    setEditing({ storeId, deviceId: device?.id ?? null })
    setFound(null)
    setMessage(null)
    setForm(device ? {
      bridge_url: device.bridge_url, printer_id: device.printer_id, serial_number: device.serial_number,
      model: device.model ?? '', operator: device.operator ?? '', operator_password: device.operator_password ?? '',
      card_terminal: !!device.card_terminal, card_manual: !!device.card_manual,
    } : emptyForm())
  }

  async function find() {
    if (!editing) return
    setBusy('find')
    setFound(null)
    setMessage(null)
    try {
      const list = await listPrinters(form.bridge_url)
      setFound(list)
      if (list.length === 1) pick(list[0])
    } catch (e) {
      setMessage({ ok: false, storeId: editing.storeId, text: e instanceof BridgeError ? `${e.message}. Отворете тази страница на компютъра в магазина, където е касовият апарат.` : 'Грешка' })
    } finally {
      setBusy(null)
    }
  }

  function pick(p: BridgePrinter) {
    setForm(f => ({ ...f, printer_id: p.id, serial_number: p.serialNumber || f.serial_number, model: p.model || f.model }))
  }

  async function save() {
    if (!editing) return
    setBusy('save')
    setMessage(null)
    const body = {
      ...(editing.deviceId ? {} : { store_id: editing.storeId }),
      bridge_url: form.bridge_url.trim(),
      printer_id: form.printer_id.trim(),
      serial_number: form.serial_number.trim().toUpperCase(),
      model: form.model.trim() || null,
      operator: form.operator.trim() || null,
      operator_password: form.operator_password.trim() || null,
      card_terminal: form.card_manual ? false : form.card_terminal,
      // Sent only when on, or when switched off here: the device can be saved before migration 20270107.
      ...(form.card_manual || devices.find(d => d.id === editing.deviceId)?.card_manual ? { card_manual: form.card_manual } : {}),
    }
    const res = await fetch(editing.deviceId ? `/api/fiscal/devices/${editing.deviceId}` : '/api/fiscal/devices', {
      method: editing.deviceId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const j = await res.json().catch(() => ({}))
    setBusy(null)
    if (!res.ok) { setMessage({ ok: false, storeId: editing.storeId, text: j.error || 'Грешка' }); return }
    setMessage({ ok: true, storeId: editing.storeId, text: 'Записано. От сега касата в този магазин печата бонове.' })
    setEditing(null)
    await load()
  }

  async function setActive(device: Device, active: boolean) {
    setBusy(device.id)
    const res = await fetch(`/api/fiscal/devices/${device.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_active: active }),
    })
    const j = await res.json().catch(() => ({}))
    setBusy(null)
    setMessage({ ok: res.ok, storeId: device.store_id, text: res.ok ? (active ? 'Включен: касата печата бонове.' : 'Изключен: касата записва продажбите без бон, както преди.') : j.error || 'Грешка' })
    await load()
  }

  async function setCardManual(device: Device, on: boolean) {
    setBusy(`manual-${device.id}`)
    const res = await fetch(`/api/fiscal/devices/${device.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(on ? { card_manual: true, card_terminal: false } : { card_manual: false }),
    })
    const j = await res.json().catch(() => ({}))
    setBusy(null)
    setMessage({
      ok: res.ok, storeId: device.store_id,
      text: res.ok
        ? on
          ? 'Карти на ръка: включено. При „Карта“ касата показва сумата за банковия терминал и печата бона, след като продавачът потвърди. Касата да се презареди.'
          : 'Карти на ръка: изключено. Касата да се презареди.'
        : j.error || 'Грешка',
    })
    await load()
  }

  async function check(device: Device) {
    setBusy(`check-${device.id}`)
    setMessage(null)
    try {
      const r = await deviceStatus(device.bridge_url, device.printer_id)
      setMessage({ ok: r.ok, storeId: device.store_id, text: r.ok ? 'Апаратът отговаря и е готов.' : r.error ?? 'Апаратът не е готов' })
    } catch (e) {
      setMessage({ ok: false, storeId: device.store_id, text: e instanceof BridgeError ? `${e.message}. Проверката работи само от компютъра в магазина.` : 'Грешка' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <SectionTitle>Касови апарати</SectionTitle>
        <Meta>Магазин с включен касов апарат: касата печата бона сама и продава и без интернет. Без апарат: продажбите се записват както досега.</Meta>
      </div>
      <Hint>
        Как се свързва апарат: 1) на компютъра в магазина се слага безплатната програма <b>ErpNet.FP</b>;
        2) отваряте тази страница на същия компютър; 3) „Добави“ → „Намери апарата“ → „Запиши“.
        Браузърът ще попита дали страницата може да достъпва устройства в локалната мрежа: отговорете „Разреши“.
      </Hint>
      {loadError && <Note tone="danger">{loadError}</Note>}

      <div className="space-y-3">
        {stores.map(store => {
          const device = devices.find(d => d.store_id === store.id && d.is_active) ?? devices.find(d => d.store_id === store.id) ?? null
          const isEditing = editing?.storeId === store.id
          return (
            <div key={store.id} className="space-y-3 rounded-lg border bg-white p-4" data-testid={`fiscal-store-${store.name}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{store.name}</p>
                  {device ? (
                    <Meta>
                      <Printer className="mr-1 inline h-3.5 w-3.5" />
                      {device.model || 'Касов апарат'} · № {device.serial_number} · {device.printer_id}
                      {device.card_manual ? ' · карти на ръка' : device.card_terminal && ' · терминал за карти към апарата'}
                    </Meta>
                  ) : <Meta>Няма касов апарат</Meta>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {device && <Badge variant={device.is_active ? 'default' : 'secondary'}>{device.is_active ? 'Включен' : 'Изключен'}</Badge>}
                  {device && device.is_active && (
                    <Button size="sm" variant="outline" className="h-9" disabled={busy !== null} onClick={() => void check(device)}>
                      {busy === `check-${device.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Провери'}
                    </Button>
                  )}
                  {device && !isEditing && textFor !== store.id && (
                    <Button size="sm" variant="outline" className="h-9" onClick={() => { setTextFor(store.id); setEditing(null); setMessage(null) }} data-testid="receipt-text-open">
                      Текст на бона
                    </Button>
                  )}
                  {!isEditing && (
                    <Button size="sm" variant="outline" className="h-9" onClick={() => { setTextFor(null); startEdit(store.id, device) }}>
                      {device ? 'Промени' : 'Добави'}
                    </Button>
                  )}
                  {device && device.is_active && !isEditing && (
                    <Button size="sm" variant={device.card_manual ? 'default' : 'outline'} className="h-9" disabled={busy !== null}
                      onClick={() => void setCardManual(device, !device.card_manual)} data-testid="card-manual-toggle"
                      title="При „Карта“ продавачът въвежда сумата на банковия терминал на ръка">
                      {busy === `manual-${device.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : `Карти на ръка: ${device.card_manual ? 'вкл.' : 'изкл.'}`}
                    </Button>
                  )}
                  {device && !isEditing && (
                    <Button size="sm" variant="ghost" className="h-9" disabled={busy !== null} onClick={() => void setActive(device, !device.is_active)}>
                      {device.is_active ? 'Изключи' : 'Включи'}
                    </Button>
                  )}
                </div>
              </div>

              {isEditing && (
                <div className="space-y-3 rounded-md border bg-slate-50 p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <label className="flex-1 space-y-1 text-sm">
                      <span className="font-medium">Адрес на ErpNet.FP</span>
                      <Input className="h-11" value={form.bridge_url} onChange={e => setForm({ ...form, bridge_url: e.target.value })} />
                    </label>
                    <Button className="h-11" variant="secondary" disabled={busy !== null} onClick={() => void find()}>
                      {busy === 'find' ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Search className="mr-1 h-4 w-4" /> Намери апарата</>}
                    </Button>
                  </div>
                  {found && found.length === 0 && <Note tone="warn" small>ErpNet.FP работи, но не вижда апарат. Проверете кабела и дали апаратът е включен.</Note>}
                  {found && found.length > 1 && (
                    <div className="flex flex-wrap gap-2">
                      {found.map(p => (
                        <Button key={p.id} size="sm" variant={form.printer_id === p.id ? 'default' : 'outline'} className="h-9" onClick={() => pick(p)}>
                          {p.model || p.id} · {p.serialNumber}
                        </Button>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <Field label="Принтер в ErpNet.FP" value={form.printer_id} onChange={v => setForm({ ...form, printer_id: v })} placeholder="dt279013" />
                    <Field label="Номер на апарата (от НАП)" value={form.serial_number} onChange={v => setForm({ ...form, serial_number: v.toUpperCase() })} placeholder="DT279013" />
                    <Field label="Модел" value={form.model} onChange={v => setForm({ ...form, model: v })} placeholder="FP-700X" />
                    <Field label="Оператор (само ако апаратът иска)" value={form.operator} onChange={v => setForm({ ...form, operator: v })} placeholder="1" />
                    <Field label="Парола на оператора" value={form.operator_password} onChange={v => setForm({ ...form, operator_password: v })} placeholder="0000" />
                  </div>
                  <label className="flex items-start gap-3 rounded-md border bg-white p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-5 w-5 shrink-0"
                      checked={form.card_manual}
                      onChange={e => setForm({ ...form, card_manual: e.target.checked })}
                      data-testid="fiscal-card-manual"
                    />
                    <span>
                      <span className="font-medium">Карти на ръка</span>
                      <span className="block text-muted-foreground">
                        Банковият терминал няма връзка с Prody. При „Карта“ касата показва сумата, продавачът я въвежда
                        на терминала и след бележката за успешно плащане натиска „Платено, печатай бон“.
                        {isDatecsX(form.model) && form.card_manual && <b className="block text-amber-800">В ErpNet.FP оставете „Automatically Activate Payment Terminal“ изключено.</b>}
                      </span>
                    </span>
                  </label>
                  {!form.card_manual && (<>
                  <label className="flex items-start gap-3 rounded-md border bg-white p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-5 w-5 shrink-0"
                      checked={form.card_terminal}
                      onChange={e => setForm({ ...form, card_terminal: e.target.checked })}
                      data-testid="fiscal-card-terminal"
                    />
                    <span>
                      <span className="font-medium">Терминалът за карти е свързан към касовия апарат</span>
                      <span className="block text-muted-foreground">
                        При „Карта“ апаратът сам подава сумата на терминала и печата бона, щом плащането мине.
                        Проверка: на служебния бон от плащане с карта има номера на апарата.
                        {isDatecsX(form.model)
                          ? form.card_terminal
                            ? <> За този модел в ErpNet.FP включете и „Automatically Activate Payment Terminal“.</>
                            : <b className="block text-amber-800">Без отметка: в ErpNet.FP оставете „Automatically Activate Payment Terminal“ изключено. Продавачът въвежда сумата на терминала и после потвърждава в касата.</b>
                          : form.card_terminal && <b className="block text-amber-800">Работи само с апарати Datecs от серията X (напр. FP-700X). При този модел отметката не се взима предвид: касата пита за плащането на терминала.</b>}
                      </span>
                    </span>
                  </label>
                  <p className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
                    <b>Терминалът е с кабел към компютъра (например BluePad на COM порт)?</b> Тогава не отмятайте горното.
                    Портът се избира на самия компютър в магазина, веднъж: оттук или от Каса → „Касов апарат“.
                  </p>
                  {!form.card_terminal && <TerminalLinkPanel compact />}
                  </>)}
                  <div className="flex gap-2">
                    <Button className="h-11" disabled={busy !== null || !form.printer_id || !form.serial_number} onClick={() => void save()}>
                      {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Запиши'}
                    </Button>
                    <Button variant="outline" className="h-11" onClick={() => setEditing(null)}>Отказ</Button>
                  </div>
                </div>
              )}

              {device && textFor === store.id && !isEditing && (
                <ReceiptTextEditor
                  deviceId={device.id}
                  storeName={store.name}
                  initialLines={device.receipt_footer ?? []}
                  initialSellerLine={!!device.receipt_seller_line}
                  onCancel={() => setTextFor(null)}
                  onSaved={() => {
                    setTextFor(null)
                    setMessage({ ok: true, storeId: store.id, text: 'Текстът е записан. Излиза на следващия бон (касата да се презареди).' })
                    void load()
                  }}
                />
              )}

              {message && message.storeId === store.id && <Note tone={message.ok ? 'success' : 'danger'} small>{message.text}</Note>}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      <Input className="h-11" value={value} placeholder={placeholder} onChange={e => onChange(e.target.value)} />
    </label>
  )
}
