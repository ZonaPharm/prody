'use client'

import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/hooks/use-toast'
import { Product } from './cart-types'
import { cartReducer, initialCartState } from './cart-reducer'
import { ProductGrid } from './product-grid'
import { CartSidebar, CartBottomBar } from './cart-sidebar'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cartCounts } from '@/lib/pos/grid'
import { attemptFor, cartKey, savedMessage, type SaleAttempt } from '@/lib/pos/sale-attempt'
import { clearCover, coverStartStore, needsCoverQuestion, readCover, saveCover } from '@/lib/pos/cover'
import { sofiaToday } from '@/lib/date-utils'
import { Note } from '@/components/ui/text'
import { DailyHintsChip, DailyHintsDialog, useDailyHints } from './daily-hints'
import { PriceNoticeDialog, usePriceNotice, useStorePrices, withStorePrices } from '@/components/price-changes/price-notice'
import { tillWarning } from '@/lib/expiry/expiry'
import type { TillDevice } from '@/lib/fiscal/server'
import { useFiscalTill, cartLines } from './fiscal/use-fiscal-till'
import { PrintDialog, type PrintState } from './fiscal/fiscal-dialogs'
import { FiscalChip, FiscalMenu } from './fiscal/fiscal-menu'
import { useKlenMirror } from './fiscal/use-klen-mirror'
import { receiptTotal, terminalOnDevice } from '@/lib/fiscal/erpnet'
import { useTillOffline } from './fiscal/use-till-offline'
import { CardPaymentDialog } from './fiscal/card-payment-dialog'
import { TodayTotals, useTodayTotals } from './today-totals'
import { ChangeBanner } from './change-banner'
import { CashCloseDialog } from './cash-close-dialog'
import { changeDue, type ChangeShown } from '@/lib/pos/change'

interface POSClientProps {
  products: Product[]
  categories: { id: string; name: string }[]
  frequentlySold: Product[]
  stores: { id: string; name: string }[]
  defaultStoreId: string
  outOfStock?: Product[]
  /** The seller's own store (Настройки → Потребители); null for an admin looking as a seller. */
  homeStoreId?: string | null
  userId?: string
  /** Printed as „Обслужи Ви: …“ when the store's receipt text asks for it. */
  sellerName?: string | null
  /** The store's касов апарат (Настройки → Касови апарати); without one the till records sales as before. */
  fiscalDevice?: TillDevice | null
  /** Отпуски: the store this seller stands in at today (approved leave), if any. */
  assignedCoverStoreId?: string | null
}

function coverStorage() {
  try { return typeof window === 'undefined' ? null : window.localStorage } catch { return null }
}

export function POSClient({ products: catalogue, categories, frequentlySold: catalogueFrequent, stores, defaultStoreId, outOfStock, homeStoreId = null, userId = '', sellerName = null, fiscalDevice = null, assignedCoverStoreId = null }: POSClientProps) {
  const router = useRouter()
  const { toast } = useToast()
  const [cart, dispatch] = useReducer(cartReducer, initialCartState)
  // Sales recorded on this screen: the product list empties its search after each one.
  const [saleCount, setSaleCount] = useState(0)
  // The id of the sale being sent; kept until the server confirms it (see sale-attempt.ts).
  const pendingSale = useRef<SaleAttempt | null>(null)
  const [selectedStoreId, setSelectedStoreId] = useState(defaultStoreId)

  const handleStoreChange = (storeId: string) => {
    setSelectedStoreId(storeId)
    const params = new URLSearchParams(window.location.search)
    params.set('store', storeId)
    router.push(`/record-sale?${params.toString()}`)
  }
  const [submitting, setSubmitting] = useState(false)
  // "Замествате ли днес в …?" (src/lib/pos/cover.ts): the payment waiting for the answer.
  const [coverAsk, setCoverAsk] = useState<{ method: string; given?: number } | null>(null)
  // „Върнете 4,45 €“ after a cash sale with the money given tapped; gone with the next product.
  const [change, setChange] = useState<ChangeShown | null>(null)
  // „Затвори касата“: the end-of-day count of the store's drawer.
  const [closeOpen, setCloseOpen] = useState(false)
  // A card terminal not wired to the касов апарат: charged first (by the till over
  // Web Serial, or by hand), then the receipt prints.
  const [cardAsk, setCardAsk] = useState<number | null>(null)

  // Standing in somewhere today: the till opens on that store.
  useEffect(() => {
    if (!userId) return
    const to = coverStartStore({
      urlStoreId: new URLSearchParams(window.location.search).get('store'),
      homeStoreId,
      confirmedStoreId: readCover(coverStorage(), userId, sofiaToday()) ?? assignedCoverStoreId,
      storeIds: stores.map(s => s.id),
    })
    // Reads localStorage, so it can only run after mount; switches the till once.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (to && to !== selectedStoreId) handleStoreChange(to)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const inCart = cartCounts(cart.items)
  const dailyHints = useDailyHints(selectedStoreId, userId)
  // „Нова цена“: before the morning hints, never in the middle of a sale (empty cart);
  // it does not close without „Разбрах“.
  const priceNotice = usePriceNotice(selectedStoreId)
  // „До изчерпване“: the old price while this store has old units of the product.
  const storePrices = useStorePrices(selectedStoreId)
  const products = useMemo(() => withStorePrices(catalogue, storePrices), [catalogue, storePrices])
  const frequentlySold = useMemo(() => withStorePrices(catalogueFrequent, storePrices), [catalogueFrequent, storePrices])
  // „Днес продадохте“: the seller's own cash and card today, read again after each sale.
  const today = useTodayTotals(selectedStoreId, saleCount)
  const fiscal = useFiscalTill({ device: fiscalDevice, userId, storeId: selectedStoreId, sellerName })
  // With a касов апарат the till must also open without internet.
  useTillOffline(!!fiscalDevice)
  // Copies each receipt and report from the device into Prody, as text (КЛЕН).
  const klen = useKlenMirror(fiscalDevice)
  const [printState, setPrintState] = useState<PrintState>({ phase: 'idle' })
  const [fiscalMenuOpen, setFiscalMenuOpen] = useState(false)
  // The payment of the sale being printed, for „Опитай пак“.
  const [printMethod, setPrintMethod] = useState<'cash' | 'card'>('cash')
  const [printChange, setPrintChange] = useState<ChangeShown | undefined>(undefined)
  // The card terminal's slip for that sale, printed on the receipt again on „Опитай пак“.
  const [printSlip, setPrintSlip] = useState<string[] | undefined>(undefined)

  /** The sale went through (recorded, or printed and queued): empty the cart. */
  const saleDone = () => {
    dispatch({ type: 'CLEAR' })
    setSaleCount(n => n + 1)
    // Back in the home store: the standing-in is over for today.
    if (userId && selectedStoreId === homeStoreId) clearCover(coverStorage(), userId, sofiaToday())
  }

  /** With a касов апарат: print first, then record (now, or when the internet is back). */
  const printAndRecord = async (method: 'cash' | 'card', slip?: string[], shown?: ChangeShown) => {
    setPrintMethod(method)
    setPrintSlip(slip)
    setPrintChange(shown)
    setPrintState({ phase: 'printing', total: receiptTotal(cartLines(cart.items)), onTerminal: method === 'card' && terminalOnDevice(fiscalDevice), change: shown })
    try {
      const out = await fiscal.sell(cart.items, method, { slip })
      if (out.status === 'printed') {
        klen.readSoon()
        setPrintState({ phase: 'idle' })
        toast({ title: 'Бонът е отпечатан', description: out.warnings.length ? out.warnings.join('; ') : undefined })
        saleDone()
        if (shown) setChange(shown)
      } else if (out.status === 'unknown') {
        setPrintState({ phase: 'unknown', error: out.error, pending: out.pending })
      } else {
        setPrintState({ phase: out.status, error: out.error })
      }
    } catch (err) {
      setPrintState({ phase: 'refused', error: (err instanceof Error && err.message) || 'Бонът не можа да се подготви' })
    }
  }

  const handleAddToCart = (product: Product) => {
    // The next customer: the last change is not theirs.
    setChange(null)
    // Expired units in this store: a note, once per product in the cart; the sale goes on.
    const old = !cart.items.some(i => i.product.id === product.id) && dailyHints.expired.find(e => e.product_id === product.id)
    if (old) toast({ title: 'Срок на годност', description: tillWarning(old) })
    dispatch({ type: 'ADD', product })
  }

  const handleAdd = (productId: string) => {
    const item = cart.items.find(i => i.product.id === productId)
    if (item) {
      dispatch({ type: 'ADD', product: item.product })
    }
  }

  const handleRemove = (productId: string) => {
    dispatch({ type: 'REMOVE', productId })
  }

  const handleSetQty = (productId: string, qty: number) => {
    dispatch({ type: 'SET_QTY', productId, qty })
  }

  // Cash or card is picked on the cart's own buttons, which also record the sale:
  // one click, on the computer as on the phone (there used to be „Завърши
  // продажба“ and then a second window asking how the customer pays).
  const handleSubmit = async (method: string, given?: number) => {
    if (cart.items.length === 0) return
    if (!['cash', 'card'].includes(method)) return

    // „Клиентът дава 20 €“: the change, from the same total the receipt has.
    let shown: ChangeShown | undefined
    if (method === 'cash' && given !== undefined) {
      const total = receiptTotal(cartLines(cart.items))
      const due = changeDue(total, given)
      if (due === null) {
        toast({ title: 'Сумата не стига за сметката', variant: 'destructive' })
        return
      }
      shown = { total, given, change: due }
    }

    if (userId && needsCoverQuestion({ homeStoreId, storeId: selectedStoreId, confirmedStoreId: readCover(coverStorage(), userId, sofiaToday()) ?? assignedCoverStoreId })) {
      setCoverAsk({ method, given })
      return
    }

    if (fiscal.enabled) {
      if (method === 'card' && !terminalOnDevice(fiscalDevice)) {
        setCardAsk(receiptTotal(cartLines(cart.items)))
        return
      }
      setSubmitting(true)
      try { await printAndRecord(method as 'cash' | 'card', undefined, shown) } finally { setSubmitting(false) }
      return
    }

    setSubmitting(true)
    try {
      const items = cart.items.map(i => ({
        product_id: i.product.id,
        quantity: i.qty,
        unit_price: i.product.price ?? 0,
      }))
      const attempt = attemptFor(pendingSale.current, cartKey(selectedStoreId, items), () => crypto.randomUUID())
      pendingSale.current = attempt

      let res: Response
      try {
        res = await fetch('/api/sales/group', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ store_id: selectedStoreId, items, payment_method: method, sale_group_id: attempt.id }),
        })
      } catch {
        // The answer is lost: the sale may or may not be in. The same id goes
        // again on the next tap, so it cannot be recorded twice.
        throw new Error('Няма връзка. Натиснете пак: продажбата няма да се запише два пъти.')
      }

      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Грешка при записване')

      pendingSale.current = null
      toast({ title: savedMessage(data) })
      saleDone()
      if (shown) setChange(shown)
    } catch (err: any) {
      toast({ title: err.message || 'Грешка при записване', variant: 'destructive' })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      {/* Desktop layout: products flow naturally, cart fixed on right */}
      <div className="hidden lg:block">
        <div className="mr-[412px]">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">Запиши продажба</h1>
              <p className="text-muted-foreground text-sm mt-1">Кликнете върху продукт за добавяне в количката</p>
            </div>
            <DailyHintsChip count={dailyHints.hints.length} onClick={() => dailyHints.setOpen(true)} className="ml-auto mr-3" />
            {fiscal.enabled && <FiscalChip fiscal={fiscal} onClick={() => setFiscalMenuOpen(true)} className="mr-3" />}
            {stores.length > 1 && (
              <Select value={selectedStoreId} onValueChange={handleStoreChange}>
                <SelectTrigger className="w-[200px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stores.map(store => (
                    <SelectItem key={store.id} value={store.id}>{store.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <ProductGrid
            products={products}
            categories={categories}
            frequentlySold={frequentlySold}
            onAddToCart={handleAddToCart}
            outOfStock={outOfStock}
            inCart={inCart}
            resetKey={saleCount}
          />
        </div>
        <div className="hidden lg:flex fixed right-6 top-6 bottom-6 w-[380px] flex-col gap-3">
          <TodayTotals sums={today.sums} loading={today.loading} onRefresh={today.refresh} onCloseTill={() => setCloseOpen(true)} className="shrink-0" />
          <ChangeBanner shown={change} onClose={() => setChange(null)} className="shrink-0" />
          <div className="min-h-0 flex-1">
            <CartSidebar
              items={cart.items}
              onAdd={handleAdd}
              onRemove={handleRemove}
              onSetQty={handleSetQty}
              onSubmit={(method, given) => handleSubmit(method, given)}
              submitting={submitting}
            />
          </div>
        </div>
      </div>

      {/* Mobile/Tablet: stacked layout */}
      <div className="lg:hidden pb-20">
        <div className="mb-3 flex items-center justify-between">
          <h1 className="text-lg font-bold">Запиши продажба</h1>
          {stores.length > 1 && (
            <Select value={selectedStoreId} onValueChange={handleStoreChange}>
              <SelectTrigger className="w-[160px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {stores.map(store => (
                  <SelectItem key={store.id} value={store.id}>{store.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>
        <TodayTotals sums={today.sums} loading={today.loading} onRefresh={today.refresh} onCloseTill={() => setCloseOpen(true)} className="mb-3" />
        {fiscal.enabled && <FiscalChip fiscal={fiscal} onClick={() => setFiscalMenuOpen(true)} className="-mt-1 mb-3 mr-2" />}
        <DailyHintsChip count={dailyHints.hints.length} onClick={() => dailyHints.setOpen(true)} className="-mt-1 mb-3" />
        <ProductGrid
          products={products}
          categories={categories}
          frequentlySold={frequentlySold}
          onAddToCart={handleAddToCart}
          outOfStock={outOfStock}
          inCart={inCart}
          resetKey={saleCount}
        />
        <div className="fixed bottom-[var(--bottom-nav-h)] left-0 right-0 z-30">
          <ChangeBanner shown={change} onClose={() => setChange(null)} className="mx-3 mb-2" />
          <CartBottomBar
            items={cart.items}
            onAdd={handleAdd}
            onRemove={handleRemove}
            onSetQty={handleSetQty}
            onSubmit={(method, given) => handleSubmit(method, given)}
            submitting={submitting}
          />
        </div>
      </div>

      <PrintDialog
        state={printState}
        onRetry={() => void printAndRecord(printMethod, printSlip, printChange)}
        onCancel={() => setPrintState({ phase: 'idle' })}
        onPrinted={async pending => {
          await fiscal.confirmPrinted(pending)
          klen.readSoon()
          setPrintState({ phase: 'idle' })
          toast({ title: 'Продажбата е записана' })
          saleDone()
          if (printChange) setChange(printChange)
        }}
        onNotPrinted={() => setPrintState({ phase: 'refused', error: 'Бонът не излезе. Опитайте пак.' })}
      />
      {fiscalDevice && (
        <FiscalMenu open={fiscalMenuOpen} onOpenChange={setFiscalMenuOpen} device={fiscalDevice} fiscal={fiscal} storeId={selectedStoreId} storeName={storeName(stores, selectedStoreId)} onPrinted={klen.readSoon} />
      )}

      <CashCloseDialog open={closeOpen} onClose={() => setCloseOpen(false)} storeId={selectedStoreId} storeName={storeName(stores, selectedStoreId)} />

      <PriceNoticeDialog
        items={priceNotice.items}
        open={priceNotice.open && cart.items.length === 0 && !coverAsk && !closeOpen && cardAsk === null && printState.phase === 'idle'}
        saving={priceNotice.saving}
        error={priceNotice.error}
        onAck={priceNotice.ack}
      />

      <DailyHintsDialog
        hints={dailyHints.hints}
        open={dailyHints.open && !priceNotice.open && !coverAsk && !closeOpen && cardAsk === null && printState.phase === 'idle'}
        onClose={dailyHints.close}
      />

      <CardPaymentDialog
        amount={cardAsk}
        onClose={() => setCardAsk(null)}
        onPaid={async (slip?: string[]) => {
          setCardAsk(null)
          setSubmitting(true)
          try { await printAndRecord('card', slip) } finally { setSubmitting(false) }
        }}
      />

      <Dialog open={coverAsk !== null} onOpenChange={o => { if (!o) setCoverAsk(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Замествате ли днес в {storeName(stores, selectedStoreId)}?</DialogTitle>
          </DialogHeader>
          <Note tone="info">
            Вашият магазин е <b>{storeName(stores, homeStoreId)}</b>. Ако кажете „Да“, продажбите днес се записват в <b>{storeName(stores, selectedStoreId)}</b> и няма да питаме отново до утре.
          </Note>
          <div className="flex flex-col gap-2 pt-2 sm:flex-row-reverse">
            <Button className="h-11 sm:flex-1" data-testid="cover-yes" onClick={() => {
              const ask = coverAsk
              saveCover(coverStorage(), userId, sofiaToday(), selectedStoreId)
              setCoverAsk(null)
              if (ask) handleSubmit(ask.method, ask.given)
            }}>
              Да, замествам днес
            </Button>
            <Button variant="outline" className="h-11 sm:flex-1" data-testid="cover-no" onClick={() => {
              setCoverAsk(null)
              if (homeStoreId) handleStoreChange(homeStoreId)
            }}>
              Не, върни {storeName(stores, homeStoreId)}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function storeName(stores: { id: string; name: string }[], id: string | null): string {
  return stores.find(st => st.id === id)?.name ?? 'друг магазин'
}
