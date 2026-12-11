'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRightLeft, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Hint, Meta, Note } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { MIN_NOTES, WRITE_OFF_REASONS, type StoreUnits } from '@/lib/products/clear-stock'

type Found = { id: string; name: string; barcode: string | null }

/**
 * „Първо разчистете наличността“: a product leaves the catalogue only with no
 * units left. For each store: „Отпиши“ (reason + what happened) or „Премести
 * към друг продукт“ (the same goods under another product, e.g. a duplicate).
 * Both are kept in „История“ and in the Дневник. When nothing is left the
 * product can be made inactive here, or deleted from „⋯“.
 */
export function ClearStockDialog({ productId, productName, status, units, open, onOpenChange }: {
  productId: string
  productName: string
  status: string
  units: StoreUnits[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const router = useRouter()
  const [storeId, setStoreId] = useState<string>(units[0]?.store_id ?? '')
  const [action, setAction] = useState<'write_off' | 'move'>('write_off')
  // null = all the units of the chosen store (follows the count after a refresh).
  const [qty, setQty] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<Found[]>([])
  const [target, setTarget] = useState<Found | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [deactivating, setDeactivating] = useState(false)

  const store = units.find(u => u.store_id === storeId) ?? units[0] ?? null
  const total = units.reduce((s, u) => s + u.qty, 0)

  // After a refresh the store just cleared drops out: `store` falls back to the next one.
  const qtyText = qty ?? (store ? String(store.qty) : '')
  const searching = action === 'move' && query.trim().length >= 2
  const shown = searching ? found : []

  useEffect(() => {
    if (!searching) return
    const ctl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/products/search?q=${encodeURIComponent(query.trim())}&limit=8`, { signal: ctl.signal })
        .then(r => r.ok ? r.json() : [])
        .then((rows: Found[]) => setFound(rows.filter(p => p.id !== productId)))
        .catch(() => {})
    }, 250)
    return () => { clearTimeout(t); ctl.abort() }
  }, [query, searching, productId])

  const n = parseInt(qtyText, 10)
  const qtyOk = store != null && Number.isInteger(n) && n > 0 && n <= store.qty
  const notesOk = notes.replace(/\s+/g, ' ').trim().length >= MIN_NOTES
  const ready = qtyOk && notesOk && (action === 'write_off' ? !!reason : !!target)

  async function submit() {
    if (!store || !ready) return
    setBusy(true); setError(''); setDone('')
    try {
      const res = await fetch(`/api/products/${productId}/clear-stock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          store_id: store.store_id,
          qty: n,
          expected: store.qty,
          reason: action === 'write_off' ? reason : undefined,
          to_product_id: action === 'move' ? target?.id : undefined,
          notes,
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.error || 'Не стана. Опитайте пак.')
        if (body.changed) router.refresh()
        return
      }
      setDone(action === 'write_off'
        ? `Отписани ${n} бр. в ${store.name}.`
        : `${n} бр. в ${store.name} са преместени към „${target?.name}“.`)
      setNotes(''); setReason(''); setTarget(null); setQuery(''); setQty(null)
      router.refresh()
    } catch {
      setError('Няма връзка. Опитайте пак.')
    } finally {
      setBusy(false)
    }
  }

  async function deactivate() {
    setDeactivating(true); setError('')
    try {
      const res = await fetch('/api/products/toggle-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ product_id: productId, status: 'inactive' }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) { setError(body.error || 'Продуктът не стана неактивен.'); return }
      onOpenChange(false)
      router.refresh()
    } finally {
      setDeactivating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Първо разчистете наличността</DialogTitle>
          <DialogDescription>
            „{productName}“ може да стане неактивен или да се изтрие, само когато няма бройки в нито един обект.
            За всяка бройка запишете какво е станало.
          </DialogDescription>
        </DialogHeader>

        {done && <Note tone="success" small>{done}</Note>}

        {units.length === 0 ? (
          <div className="space-y-3">
            <Note tone="success">Няма бройки в обектите.</Note>
            {status === 'active' ? (
              <Button onClick={deactivate} disabled={deactivating} className="w-full">
                {deactivating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Направи продукта неактивен
              </Button>
            ) : (
              <Hint small>Продуктът вече е неактивен. Ако трябва да се изтрие, ползвайте „⋯“ → „Изтрий продукта“.</Hint>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Обект ({total} бр. общо)</Label>
              <div className="flex flex-wrap gap-2">
                {units.map(u => (
                  <button
                    key={u.store_id}
                    type="button"
                    onClick={() => { setStoreId(u.store_id); setQty(null); setError(''); setDone('') }}
                    className={cn(
                      'rounded-md border px-3 py-1.5 text-sm',
                      u.store_id === store?.store_id ? 'border-slate-900 bg-slate-900 text-white' : 'bg-white hover:bg-slate-50',
                    )}
                  >
                    {u.name}: <strong>{u.qty}</strong> бр.
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button type="button" variant={action === 'write_off' ? 'default' : 'outline'} onClick={() => { setAction('write_off'); setError('') }}>
                <Trash2 className="mr-2 h-4 w-4" />
                Отпиши
              </Button>
              <Button type="button" variant={action === 'move' ? 'default' : 'outline'} onClick={() => { setAction('move'); setError('') }}>
                <ArrowRightLeft className="mr-2 h-4 w-4" />
                Премести към друг продукт
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="clear-qty">Бройки</Label>
              <Input id="clear-qty" type="number" min={1} max={store?.qty} inputMode="numeric" value={qtyText} onChange={e => setQty(e.target.value)} className="w-32" />
              {!qtyOk && qtyText !== '' && <Meta className="text-red-700">От 1 до {store?.qty}.</Meta>}
            </div>

            {action === 'write_off' ? (
              <div className="space-y-1.5">
                <Label htmlFor="clear-reason">Причина</Label>
                <Select value={reason} onValueChange={setReason}>
                  <SelectTrigger id="clear-reason"><SelectValue placeholder="Изберете причина" /></SelectTrigger>
                  <SelectContent>
                    {WRITE_OFF_REASONS.map(r => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="clear-target">Към кой продукт отиват бройките</Label>
                {target ? (
                  <div className="flex items-center justify-between gap-2 rounded-md border bg-slate-50 px-3 py-2 text-sm">
                    <span className="min-w-0 truncate font-medium">{target.name}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setTarget(null)}>Смени</Button>
                  </div>
                ) : (
                  <>
                    <Input id="clear-target" placeholder="Име на продукта" value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" />
                    {shown.length > 0 && (
                      <ul className="max-h-48 overflow-y-auto rounded-md border bg-white text-sm">
                        {shown.map(p => (
                          <li key={p.id}>
                            <button type="button" className="w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => { setTarget(p); setFound([]) }}>
                              {p.name}{p.barcode ? <span className="ml-2 text-xs text-slate-500">{p.barcode}</span> : null}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Hint small>Само активни продукти. Бройките остават в същия обект, на същата покупна цена.</Hint>
                  </>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="clear-notes">Какво е станало (задължително)</Label>
              <Textarea
                id="clear-notes"
                rows={2}
                maxLength={500}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                placeholder={action === 'write_off' ? 'Например: заведен два пъти, стоката е по „…“' : 'Например: същата стока, заведена като нов продукт с нова цена'}
              />
            </div>

            {error && <Note tone="danger" small>{error}</Note>}

            <Button className="w-full" onClick={submit} disabled={!ready || busy}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {action === 'write_off'
                ? `Отпиши ${qtyOk ? n : ''} бр.${store ? ` в ${store.name}` : ''}`
                : `Премести ${qtyOk ? n : ''} бр.${target ? ` към „${target.name}“` : ''}`}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
