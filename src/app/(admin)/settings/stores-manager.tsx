'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { logFromBrowser } from '@/lib/audit-client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Pencil, Check, X } from 'lucide-react'

interface Store {
  id: string
  name: string
  address: string | null
  is_active: boolean
  is_warehouse?: boolean | null
  /** Has a field in „Разпределение“ of deliveries and supplier orders (20261224_store_in_distribution). */
  in_distribution?: boolean
  /** Външен склад: only keeps our stock, nothing sold there (20261225_external_storage). */
  is_external_storage?: boolean
  /** The hidden place for stock with a courier (migration 20261203_courier_trips): never listed here. */
  is_transit?: boolean
  city?: string | null
  post_code?: string | null
  street?: string | null
  phone?: string | null
  contact_name?: string | null
}

/** What a courier needs to bring a parcel to the store (and later to take one from it). */
const COURIER_FIELDS = [
  { key: 'city', label: 'Град', placeholder: 'Варна' },
  { key: 'post_code', label: 'Пощенски код', placeholder: '9000' },
  { key: 'street', label: 'Улица и номер', placeholder: 'ул. Преслав 12' },
  { key: 'phone', label: 'Телефон', placeholder: '0888 123 456' },
  { key: 'contact_name', label: 'Лице за контакт', placeholder: 'Име и фамилия' },
] as const
type CourierKey = (typeof COURIER_FIELDS)[number]['key']
type CourierValues = Record<CourierKey, string>

const emptyCourier = (): CourierValues => ({ city: '', post_code: '', street: '', phone: '', contact_name: '' })

function courierLine(store: Store): string {
  return [[store.post_code, store.city].filter(Boolean).join(' '), store.street, store.phone, store.contact_name]
    .map(v => (v ?? '').trim())
    .filter(Boolean)
    .join(' · ')
}

export function StoresManager() {
  const [stores, setStores] = useState<Store[]>([])
  const [name, setName] = useState('')
  const [address, setAddress] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editAddress, setEditAddress] = useState('')
  const [editCourier, setEditCourier] = useState<CourierValues>(emptyCourier())

  const fetchStores = async () => {
    const supabase = createClient()
    const { data } = await supabase.from('stores').select('*').order('name')
    setStores(((data as Store[]) || []).filter(s => s.is_transit !== true))
  }

  useEffect(() => {
    fetchStores()
  }, [])

  const handleAdd = async () => {
    if (!name.trim()) return
    setError('')
    setLoading(true)
    const supabase = createClient()
    const { data: created, error: insertError } = await (supabase.from('stores') as any).insert({
      name: name.trim(),
      address: address.trim() || null,
    }).select('id').single()
    if (insertError) {
      setError(insertError.message)
      setLoading(false)
      return
    }
    if (created?.id) logFromBrowser('store_created', created.id)
    setName('')
    setAddress('')
    await fetchStores()
    setLoading(false)
  }

  const startEdit = (store: Store) => {
    setEditingId(store.id)
    setEditName(store.name)
    setEditAddress(store.address || '')
    setEditCourier({
      city: store.city ?? '',
      post_code: store.post_code ?? '',
      street: store.street ?? '',
      phone: store.phone ?? '',
      contact_name: store.contact_name ?? '',
    })
  }

  const cancelEdit = () => {
    setEditingId(null)
  }

  const saveEdit = async (storeId: string) => {
    if (!editName.trim()) return
    setError('')
    const supabase = createClient()
    const courier = Object.fromEntries(COURIER_FIELDS.map(f => [f.key, editCourier[f.key].trim() || null]))
    const { error: updateError } = await (supabase.from('stores') as any)
      .update({ name: editName.trim(), address: editAddress.trim() || null, ...courier })
      .eq('id', storeId)
    if (updateError) {
      setError(updateError.message)
      return
    }
    logFromBrowser('store_updated', storeId)
    setEditingId(null)
    await fetchStores()
  }

  const handleToggleActive = async (store: Store) => {
    setError('')
    const updated = !store.is_active
    setStores((prev) =>
      prev.map((s) => (s.id === store.id ? { ...s, is_active: updated } : s))
    )
    const supabase = createClient()
    const { error: updateError } = await (supabase.from('stores') as any)
      .update({ is_active: updated })
      .eq('id', store.id)
    if (updateError) {
      setStores((prev) =>
        prev.map((s) => (s.id === store.id ? { ...s, is_active: !updated } : s))
      )
      setError(updateError.message)
      return
    }
    logFromBrowser(updated ? 'store_activated' : 'store_deactivated', store.id)
  }

  const handleToggleExternal = async (store: Store) => {
    setError('')
    const updated = store.is_external_storage !== true
    const set = (v: boolean) => setStores(prev => prev.map(s => (s.id === store.id ? { ...s, is_external_storage: v } : s)))
    set(updated)
    const supabase = createClient()
    const { error: updateError } = await (supabase.from('stores') as any)
      .update({ is_external_storage: updated })
      .eq('id', store.id)
    if (updateError) {
      set(!updated)
      setError(/is_external_storage/.test(updateError.message)
        ? '„Външен склад“ още не е включен в базата. Пуснете SQL файла за него и опитайте пак.'
        : updateError.message)
      return
    }
    logFromBrowser(updated ? 'store_external_on' : 'store_external_off', store.id)
  }

  const handleToggleDistribution = async (store: Store) => {
    setError('')
    const updated = store.in_distribution === false
    const set = (v: boolean) => setStores(prev => prev.map(s => (s.id === store.id ? { ...s, in_distribution: v } : s)))
    set(updated)
    const supabase = createClient()
    const { error: updateError } = await (supabase.from('stores') as any)
      .update({ in_distribution: updated })
      .eq('id', store.id)
    if (updateError) {
      set(!updated)
      setError(/in_distribution/.test(updateError.message)
        ? 'Отметката още не е включена в базата. Пуснете SQL файла за нея и опитайте пак.'
        : updateError.message)
      return
    }
    logFromBrowser(updated ? 'store_distribution_on' : 'store_distribution_off', store.id)
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-md text-sm">
          {error}
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label className="text-sm font-medium mb-1 block">Име на магазин</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Нов магазин" />
        </div>
        <div className="flex-1">
          <label className="text-sm font-medium mb-1 block">Адрес (незадължително)</label>
          <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Адрес" />
        </div>
        <Button onClick={handleAdd} disabled={loading || !name.trim()}>Добави</Button>
      </div>

      <div className="space-y-1">
        {stores.map((store) => (
          <div key={store.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 border-b">
            {editingId === store.id ? (
              <div className="w-full space-y-3 py-1">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="space-y-1 text-sm">
                    <span className="block font-medium">Име</span>
                    <Input className="h-9 text-sm" value={editName} onChange={(e) => setEditName(e.target.value)} placeholder="Име" />
                  </label>
                  <label className="space-y-1 text-sm">
                    <span className="block font-medium">Адрес (както досега)</span>
                    <Input className="h-9 text-sm" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} placeholder="Адрес" />
                  </label>
                </div>
                <div className="space-y-2">
                  <p className="text-sm font-medium">За куриера <span className="font-normal text-muted-foreground">(къде носи пратките и кого търси)</span></p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {COURIER_FIELDS.map(f => (
                      <label key={f.key} className={f.key === 'street' ? 'space-y-1 text-sm sm:col-span-2' : 'space-y-1 text-sm'}>
                        <span className="block text-muted-foreground">{f.label}</span>
                        <Input
                          className="h-9 text-sm"
                          value={editCourier[f.key]}
                          onChange={(e) => setEditCourier(prev => ({ ...prev, [f.key]: e.target.value }))}
                          placeholder={f.placeholder}
                          inputMode={f.key === 'phone' || f.key === 'post_code' ? 'tel' : undefined}
                          aria-label={f.label}
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => saveEdit(store.id)} disabled={!editName.trim()}>
                    <Check className="mr-1 h-4 w-4" />Запиши
                  </Button>
                  <Button size="sm" variant="ghost" onClick={cancelEdit}>
                    <X className="mr-1 h-4 w-4" />Откажи
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <span className="min-w-0 flex-1 font-medium">{store.name}
                  <span className="block text-sm font-normal text-muted-foreground sm:ml-3 sm:inline">{store.address || '—'}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {courierLine(store) ? `За куриера: ${courierLine(store)}` : 'Няма адрес за куриер'}
                  </span>
                  {!store.is_warehouse && (
                    <span className="mt-1 flex flex-col gap-1 font-normal">
                      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                        <Checkbox
                          checked={store.is_external_storage === true}
                          onCheckedChange={() => handleToggleExternal(store)}
                          aria-label={`${store.name}: външен склад`}
                        />
                        Външен склад
                      </label>
                      {store.is_external_storage === true ? (
                        <span className="text-xs text-muted-foreground">
                          Само пази наша стока. Без каса и продажби, не е в разпределението; наличността се брои по доставна цена.{' '}
                          <Link href={`/inventory/movements?store=${store.id}`} className="font-medium text-blue-700 hover:underline">Наличност и движения</Link>
                        </span>
                      ) : (
                        <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                          <Checkbox
                            checked={store.in_distribution !== false}
                            onCheckedChange={() => handleToggleDistribution(store)}
                            aria-label={`${store.name}: участва в разпределението на доставки`}
                          />
                          Участва в разпределението на доставки
                        </label>
                      )}
                    </span>
                  )}
                </span>
                <Badge variant={store.is_active ? 'default' : 'destructive'}>
                  {store.is_active ? 'Активен' : 'Неактивен'}
                </Badge>
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => startEdit(store)}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button variant="ghost" size="sm" onClick={() => handleToggleActive(store)}>
                  {store.is_active ? 'Деактивирай' : 'Активирай'}
                </Button>
              </>
            )}
          </div>
        ))}
        {stores.length === 0 && (
          <p className="text-muted-foreground text-sm">Няма създадени магазини.</p>
        )}
      </div>
    </div>
  )
}
