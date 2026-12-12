'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { CartItem } from './cart-types'
import { Minus, Plus, X, ShoppingCart } from 'lucide-react'
import { parseTypedQty } from '@/lib/pos/grid'
import { cn } from '@/lib/utils'
import { euroBg, parseGiven, shortBy, suggestedNotes } from '@/lib/pos/change'

/**
 * The number of pieces in a cart row. It can be typed („10“ for ten packs)
 * instead of pressing + ten times; − and + still work around it.
 */
function QtyBox({ qty, name, onSetQty, className }: { qty: number; name: string; onSetQty: (qty: number) => void; className?: string }) {
  const [text, setText] = useState(String(qty))
  // − / + and new scans change the number from outside.
  const [shown, setShown] = useState(qty)
  if (qty !== shown) {
    setShown(qty)
    setText(String(qty))
  }
  return (
    <input
      type="text"
      inputMode="numeric"
      aria-label={`Брой ${name}`}
      data-testid="cart-qty"
      value={text}
      onFocus={e => e.currentTarget.select()}
      onChange={e => {
        setText(e.target.value)
        const n = parseTypedQty(e.target.value)
        if (n !== null) onSetQty(n)
      }}
      onBlur={() => setText(String(qty))}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      className={cn('rounded-md border border-transparent bg-transparent text-center font-semibold tabular-nums hover:border-slate-300 focus:border-primary focus:bg-white focus:outline-none', className)}
    />
  )
}

/** Pay in cash or by card: one tap records the sale (phone drawer and computer cart alike). */
function PayButtons({ disabled, onPay, className }: { disabled: boolean; onPay: (method: 'cash' | 'card') => void; className?: string }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button className={cn('bg-blue-600 text-base hover:bg-blue-700', className)} data-testid="pay-cash" disabled={disabled} onClick={() => onPay('cash')}>
        💵 В брой
      </Button>
      <Button className={cn('bg-emerald-600 text-base hover:bg-emerald-700', className)} data-testid="pay-card" disabled={disabled} onClick={() => onPay('card')}>
        💳 С карта
      </Button>
    </div>
  )
}

/**
 * „Клиентът дава“: the notes a customer is likely to hand over for this total, and a
 * box for any other sum. A tap on a note records the sale in cash, like „В брой“,
 * and the till then shows the change in big letters (Владимир 11.12.2026: the
 * sellers should not count it themselves, and it must not slow them down).
 * „В брой“ alone stays the exact sum.
 */
export function CashGiven({ total, disabled, onPay, big }: { total: number; disabled: boolean; onPay: (given: number) => void; big?: boolean }) {
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const notes = suggestedNotes(total)
  if (notes.length === 0) return null
  const typed = () => {
    const given = parseGiven(text)
    if (given === null) { setProblem('Напишете сума, например 20 или 20,50'); return }
    const short = shortBy(total, given)
    if (short > 0) { setProblem(`Не стига ${euroBg(short)}`); return }
    setProblem(null)
    setText('')
    onPay(given)
  }
  return (
    <div data-testid="cash-given" className="space-y-1.5">
      <p className="text-xs text-muted-foreground">Клиентът дава в брой (ще видите рестото):</p>
      <div className="flex gap-1.5">
        {notes.map(n => (
          <Button
            key={n}
            type="button"
            variant="outline"
            data-testid="cash-note"
            disabled={disabled}
            onClick={() => { setProblem(null); onPay(n) }}
            className={cn('flex-1 border-blue-300 px-1 font-semibold tabular-nums text-blue-900 hover:bg-blue-50', big ? 'h-12 text-base' : 'h-10')}
          >
            {n} €
          </Button>
        ))}
        <form
          className="flex min-w-0 flex-[1.4]"
          onSubmit={e => { e.preventDefault(); typed() }}
        >
          <input
            type="text"
            inputMode="decimal"
            aria-label="Друга сума, която дава клиентът"
            data-testid="cash-other"
            placeholder="друга"
            title="Друга сума"
            value={text}
            disabled={disabled}
            onChange={e => { setText(e.target.value); setProblem(null) }}
            className={cn('w-full min-w-0 rounded-l-md border border-r-0 border-blue-300 px-1 text-center tabular-nums focus:border-primary focus:outline-none', big ? 'h-12 text-base' : 'h-10 text-sm')}
          />
          <Button type="submit" aria-label="Плати с тази сума" disabled={disabled || !text.trim()} className={cn('rounded-l-none bg-blue-600 px-2 hover:bg-blue-700', big ? 'h-12' : 'h-10')}>
            ✓
          </Button>
        </form>
      </div>
      {problem && <p role="alert" className="text-sm font-medium text-red-600">{problem}</p>}
    </div>
  )
}

interface CartSidebarProps {
  items: CartItem[]
  onAdd: (productId: string) => void
  onRemove: (productId: string) => void
  onSetQty: (productId: string, qty: number) => void
  /** Records the sale paid this way; `given` = the cash the customer handed over, for the change. */
  onSubmit: (method: 'cash' | 'card', given?: number) => void
  submitting: boolean
}

export function CartSidebar({ items, onAdd, onRemove, onSetQty, onSubmit, submitting }: CartSidebarProps) {
  const total = items.reduce((sum, i) => sum + i.qty * (i.product.price ?? 0), 0)

  return (
    <div className="flex flex-col h-full rounded-lg border bg-white">
      <div className="p-4 border-b">
        <h2 className="font-semibold text-lg flex items-center gap-2">
          <ShoppingCart className="h-5 w-5" />
          Количка
          {items.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground">
              ({items.length})
            </span>
          )}
        </h2>
      </div>

      {items.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-8 text-center text-muted-foreground text-sm">
          <p>Добавете продукти от мрежата</p>
        </div>
      ) : (
        <div className="flex-1 overflow-auto">
          <div className="p-3 space-y-2">
            {items.map(item => (
              <div
                key={item.product.id}
                className="flex items-center gap-2 p-3 rounded-md border bg-slate-50/50"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium line-clamp-2" title={item.product.name}>{item.product.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.product.price != null ? `${item.product.price.toFixed(2)} €` : '—'}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    aria-label="Едно по-малко"
                    onClick={() => item.qty <= 1 ? onRemove(item.product.id) : onSetQty(item.product.id, item.qty - 1)}
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </Button>
                  <QtyBox qty={item.qty} name={item.product.name} onSetQty={n => onSetQty(item.product.id, n)} className="h-8 w-10 text-sm" />
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-8 w-8"
                    aria-label="Едно повече"
                    onClick={() => onAdd(item.product.id)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </Button>
                </div>

                <div className="text-right min-w-[60px]">
                  <p className="text-sm font-semibold tabular-nums">
                    {((item.product.price ?? 0) * item.qty).toFixed(2)} €
                  </p>
                </div>

                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-red-500 shrink-0"
                  onClick={() => onRemove(item.product.id)}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="p-4 border-t space-y-3">
        <div className="flex items-center justify-between text-lg font-bold">
          <span>Общо</span>
          <span className="tabular-nums">{total.toFixed(2)} €</span>
        </div>
        {submitting ? (
          <Button className="h-12 w-full" disabled>Записване…</Button>
        ) : (
          <>
            {items.length > 0 && <p className="text-sm text-muted-foreground">Как плаща клиентът? Натискането записва продажбата.</p>}
            <PayButtons className="h-12" disabled={items.length === 0} onPay={m => onSubmit(m)} />
            {items.length > 0 && <CashGiven total={total} disabled={false} onPay={given => onSubmit('cash', given)} />}
          </>
        )}
      </div>
    </div>
  )
}

// CartBottomBar — mobile sticky bar + expandable drawer
export function CartBottomBar({ items, onAdd, onRemove, onSetQty, onSubmit, submitting }: CartBottomBarProps) {
  const total = items.reduce((sum, i) => sum + i.qty * (i.product.price ?? 0), 0)
  const pieces = items.reduce((sum, i) => sum + i.qty, 0)
  const [expanded, setExpanded] = useState(false)
  const pay = (method: 'cash' | 'card', given?: number) => {
    setExpanded(false)
    onSubmit(method, given)
  }

  return (
    <>
      {/* Collapsed bar: what is in the cart, and the one next step */}
      <div className="border-t bg-white px-3 py-2 flex items-center gap-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
        <button
          type="button"
          data-testid="cart-open"
          className="flex items-center gap-2 flex-1 min-w-0 h-11 text-left disabled:opacity-60"
          disabled={items.length === 0}
          onClick={() => setExpanded(true)}
        >
          <span className="relative">
            <ShoppingCart className="h-6 w-6" />
            {pieces > 0 && (
              <span className="absolute -right-2 -top-2 min-w-5 rounded-full bg-emerald-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">{pieces}</span>
            )}
          </span>
          {items.length > 0 ? (
            <span className="ml-1 min-w-0">
              <span className="block text-base font-bold tabular-nums leading-tight">{total.toFixed(2)} €</span>
              <span className="block text-xs text-primary leading-tight">Виж количката</span>
            </span>
          ) : (
            <span className="ml-1 text-sm text-muted-foreground">Докоснете продукт, за да го добавите</span>
          )}
        </button>
        {items.length > 0 && (
          <Button
            className="h-11 px-5 text-base"
            onClick={() => setExpanded(true)}
            disabled={submitting}
          >
            {submitting ? 'Записване…' : 'Плащане'}
          </Button>
        )}
      </div>

      {/* Expanded drawer: change pieces, then pay in cash or by card in one tap.
          In a portal: the bar sits in a fixed layer under the tab bar, and the
          drawer has to cover the tab bar, or it hides the payment buttons. */}
      {expanded && typeof document !== 'undefined' && createPortal(
        <>
          <div className="fixed inset-0 bg-black/50 z-40" onClick={() => setExpanded(false)} />
          <div className="fixed inset-x-0 bottom-0 z-50 bg-white rounded-t-2xl shadow-2xl max-h-[85vh] flex flex-col pb-[env(safe-area-inset-bottom)]" role="dialog" aria-label="Количка">
            <div className="px-4 pt-3 pb-2 border-b flex items-center justify-between">
              <h3 className="font-semibold text-lg">Количка <span className="text-sm font-normal text-muted-foreground">({pieces} бр.)</span></h3>
              <Button variant="ghost" className="h-10" onClick={() => setExpanded(false)}>Добави още</Button>
            </div>
            <div className="flex-1 overflow-auto p-3 space-y-2">
              {items.map(item => (
                <div key={item.product.id} className="flex items-center gap-2 p-2 rounded-lg border bg-slate-50/50">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium line-clamp-2" title={item.product.name}>{item.product.name}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {item.product.price != null ? `${item.product.price.toFixed(2)} €` : '—'}
                      {item.qty > 1 && item.product.price != null && <> · общо <b className="text-slate-700">{(item.product.price * item.qty).toFixed(2)} €</b></>}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Button variant="outline" size="icon" className="h-10 w-10" aria-label="Едно по-малко"
                      onClick={() => item.qty <= 1 ? onRemove(item.product.id) : onSetQty(item.product.id, item.qty - 1)}>
                      <Minus className="h-4 w-4" />
                    </Button>
                    <QtyBox qty={item.qty} name={item.product.name} onSetQty={n => onSetQty(item.product.id, n)} className="h-10 w-11 text-base" />
                    <Button variant="outline" size="icon" className="h-10 w-10" aria-label="Едно повече"
                      onClick={() => onAdd(item.product.id)}>
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                  <Button variant="ghost" size="icon" className="h-10 w-10 text-red-500" aria-label="Махни от количката"
                    onClick={() => onRemove(item.product.id)}>
                    <X className="h-5 w-5" />
                  </Button>
                </div>
              ))}
            </div>
            <div className="p-3 border-t space-y-3">
              <div className="flex items-center justify-between text-xl font-bold">
                <span>Общо</span>
                <span className="tabular-nums">{total.toFixed(2)} €</span>
              </div>
              <p className="text-sm text-muted-foreground">Как плаща клиентът? Натискането записва продажбата.</p>
              <PayButtons className="h-14" disabled={submitting || items.length === 0} onPay={m => pay(m)} />
              <CashGiven total={total} big disabled={submitting || items.length === 0} onPay={given => pay('cash', given)} />
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  )
}

interface CartBottomBarProps {
  items: CartItem[]
  onAdd: (productId: string) => void
  onRemove: (productId: string) => void
  onSetQty: (productId: string, qty: number) => void
  /** Records the sale paid this way; `given` = the cash the customer handed over, for the change. */
  onSubmit: (method: 'cash' | 'card', given?: number) => void
  submitting: boolean
}
