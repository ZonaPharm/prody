'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Hint, Note } from '@/components/ui/text'
import { Ban, Loader2, Minus, Plus } from 'lucide-react'
import { FiscalReversalDialog } from './fiscal-reversal-dialog'

/**
 * „Сторно“ on a sale row. A row of 1: two taps („Сигурен?“), as always. A row of
 * more: first how many units come back (all by default); fewer than all is a
 * partial сторно — the rest stays sold. With a касов бон the сторно is printed
 * first (FiscalReversalDialog), for those units only.
 */
export function VoidSaleButton({ saleId, quantity = 1, price, name }: {
  saleId: string
  /** Units on the row. */
  quantity?: number
  /** Price of one unit, to show the sum that goes back. */
  price?: number
  name?: string
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  // Rows of more than 1: the „how many“ dialog.
  const [asking, setAsking] = useState(false)
  const [count, setCount] = useState(quantity)
  const [error, setError] = useState<string | null>(null)
  // The id the returned units get; made once per сторно, so a second tap is one сторно.
  const [partId, setPartId] = useState(() => crypto.randomUUID())
  // The sale has a касов бон: the сторно is printed first (FiscalReversalDialog).
  const [reversal, setReversal] = useState<number | null>(null)

  const send = async (units: number) => {
    setLoading(true)
    setError(null)
    try {
      const part = units < quantity
      const res = await fetch('/api/sales/void', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(part ? { sale_id: saleId, quantity: units, part_id: partId } : { sale_id: saleId }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        if (res.status === 409 && err.needs_reversal) {
          setAsking(false)
          setConfirmed(false)
          setReversal(units)
          return
        }
        if (asking) setError(err.error || 'Грешка')
        else alert(err.error || 'Грешка')
        setConfirmed(false)
        return
      }
      setAsking(false)
      router.refresh()
    } catch {
      if (asking) setError('Грешка при сторниране')
      else alert('Грешка при сторниране')
    } finally {
      setLoading(false)
    }
  }

  const handleClick = () => {
    if (quantity > 1) {
      setCount(quantity)
      setError(null)
      setPartId(crypto.randomUUID())
      setAsking(true)
      return
    }
    if (!confirmed) { setConfirmed(true); return }
    void send(1)
  }

  const sum = price != null ? (price * count).toFixed(2) : null

  return (
    <>
    {reversal != null && (
      <FiscalReversalDialog saleId={saleId} quantity={reversal} open onClose={() => setReversal(null)}
        onDone={() => { setReversal(null); router.refresh() }} />
    )}
    <Dialog open={asking} onOpenChange={o => { if (!o && !loading) setAsking(false) }}>
      <DialogContent className="sm:max-w-sm" data-testid="void-units-dialog">
        <DialogHeader><DialogTitle>Сторно</DialogTitle></DialogHeader>
        {name && <p className="text-sm"><b>{name}</b> — продадени {quantity} бр.</p>}
        <div>
          <p className="mb-2 text-sm font-medium">Колко броя връщате?</p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="icon" className="h-12 w-12" aria-label="Един брой по-малко"
              disabled={loading || count <= 1} onClick={() => setCount(c => Math.max(1, c - 1))}>
              <Minus className="h-5 w-5" />
            </Button>
            <input
              type="number" inputMode="numeric" min={1} max={quantity} value={count}
              aria-label="Брой за сторно"
              className="h-12 w-20 rounded-md border text-center text-lg font-semibold tabular-nums"
              disabled={loading}
              onChange={e => {
                const n = parseInt(e.target.value, 10)
                if (Number.isFinite(n)) setCount(Math.min(quantity, Math.max(1, n)))
              }}
            />
            <Button variant="outline" size="icon" className="h-12 w-12" aria-label="Един брой повече"
              disabled={loading || count >= quantity} onClick={() => setCount(c => Math.min(quantity, c + 1))}>
              <Plus className="h-5 w-5" />
            </Button>
            <span className="text-sm text-muted-foreground">от {quantity}</span>
          </div>
        </div>
        <Hint small>
          {count < quantity
            ? <>Сторнират се {count} бр.{sum && <> за <b className="tabular-nums">{sum} €</b></>}. Остават продадени {quantity - count} бр. Върнатите бройки влизат отново в наличността на обекта.</>
            : <>Сторнира се целият ред{sum && <> за <b className="tabular-nums">{sum} €</b></>}. Бройките влизат отново в наличността на обекта.</>}
        </Hint>
        {error && <Note tone="danger" small>{error}</Note>}
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button className="h-12 sm:flex-1" variant="destructive" disabled={loading} onClick={() => void send(count)}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : `Сторнирай ${count} бр.`}
          </Button>
          <Button variant="outline" className="h-12 sm:flex-1" disabled={loading} onClick={() => setAsking(false)}>Отказ</Button>
        </div>
      </DialogContent>
    </Dialog>
    <Button
      size="sm"
      variant="ghost"
      className={`h-9 lg:h-7 text-xs ${confirmed ? 'text-red-600 hover:text-red-700 bg-red-50' : 'text-muted-foreground hover:text-red-500'}`}
      onClick={handleClick}
      disabled={loading}
    >
      {loading && !asking ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3 mr-1" />}
      {confirmed ? 'Сигурен?' : 'Сторно'}
    </Button>
    </>
  )
}
