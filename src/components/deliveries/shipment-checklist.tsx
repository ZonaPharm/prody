'use client'

import { useCallback, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Input } from '@/components/ui/input'
import {
  buildConfirmBody,
  buildPackBody,
  checklistSummary,
  storeDifferences,
  storeReceiptStatement,
  type RowState,
} from '@/lib/deliveries/checklist'
import { formatDeliveryNumber, formatMoney, formatShipmentNumber } from '@/lib/deliveries/format'
import type { ShipmentLineView } from '@/lib/deliveries/work'
import { cn } from '@/lib/utils'
import { ProductThumb } from './product-picker'
import { ProblemButton, ProblemDialog, ProblemText, RowTick, ScanCount, ScanFlash, SignBar, postJson, rowTone } from './checklist-ui'
import { ScanBar, ScanNoticeBanner } from '@/components/scan/scan-ui'
import { useCountScan } from '@/components/scan/use-count-scan'
import { countProgress, type CountRow } from '@/lib/barcodes/count'
import type { ProblemKind } from '@/lib/deliveries/checklist'
import { Empty, Note } from '@/components/ui/text'
import { afterStep } from '@/components/next-step/next-step'

/**
 * One shipment, line by line. Two uses:
 *   mode 'pack'  — in Офис, before the trip leaves: ticked = in the boxes;
 *                  the box count is typed once; the signature packs the shipment.
 *   mode 'store' — in the store, when the boxes arrive: ticked = received;
 *                  short lines become signals and leave the store's stock.
 * Every line must be ticked or marked before signing.
 *
 * Scanning counts the pieces (src/components/scan/use-count-scan.ts): a row is
 * ticked when all its pieces are scanned; a product that is not in the shipment
 * or one too many is a red notice with a buzz.
 */
export function ShipmentChecklist({ mode, shipmentId, number, storeName, lines, userName, doneHref }: {
  mode: 'pack' | 'store'
  shipmentId: string
  number: number
  storeName: string
  lines: ShipmentLineView[]
  userName: string
  doneHref: string
}) {
  const router = useRouter()
  const [state, setState] = useState<Record<string, RowState>>({})
  const [boxes, setBoxes] = useState('')
  const [problemFor, setProblemFor] = useState<{ line: ShipmentLineView; initial?: { kind: ProblemKind; qty: number } } | null>(null)
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')

  const rows = lines.map(l => ({ line_id: l.id, qty: l.qty, office: l.plan_id == null }))
  const pack = buildPackBody(rows, state)
  const confirm = buildConfirmBody(rows, state)
  const missing = mode === 'pack' ? pack.missing : confirm.missing
  const problems = lines.filter(l => state[l.id]?.problem).length
  const units = mode === 'pack'
    ? pack.body.lines.reduce((s, l) => s + l.qty, 0)
    : confirm.lines.reduce((s, l) => s + l.received_qty, 0)
  const done = lines.length - missing
  const boxCount = boxes.trim() === '' ? 0 : Number(boxes)
  const needBoxes = mode === 'pack' && !(Number.isInteger(boxCount) && boxCount >= 1)

  const setRow = useCallback((id: string, patch: Partial<RowState>) => {
    setState(prev => {
      const cur = prev[id] ?? { checked: false, problem: null }
      return { ...prev, [id]: { ...cur, ...patch } }
    })
  }, [])

  const scanRows: CountRow[] = useMemo(() => lines.map(l => ({
    id: l.id,
    name: l.product_name,
    expected: l.qty,
    codes: { barcode: l.barcode, internal_barcode: l.internal_barcode },
    ticked: !!state[l.id]?.checked && !state[l.id]?.problem,
  })), [lines, state])
  const scan = useCountScan({
    rows: scanRows,
    listName: 'тази пратка',
    // A row marked "Не е наред" keeps its problem: scanning it full does not tick it.
    onComplete: useCallback((id: string) => setState(prev => prev[id]?.problem ? prev : { ...prev, [id]: { checked: true, problem: null } }), []),
    onIncomplete: useCallback((id: string) => setRow(id, { checked: false }), [setRow]),
    enabled: !signing,
  })
  const shortKind: ProblemKind = mode === 'pack' ? 'partial' : 'short'

  async function sign() {
    setSigning(true)
    setError('')
    try {
      if (mode === 'pack') {
        await postJson(`/api/deliveries/shipments/${shipmentId}/pack`, { ...pack.body, box_count: boxCount }, 'Опаковането не мина')
        afterStep('packed', { id: shipmentId })
      } else {
        await postJson(`/api/shipments/${shipmentId}/confirm`, { lines: confirm.lines }, 'Потвърждението не мина')
        afterStep('store-accepted', { id: shipmentId })
      }
      router.push(doneHref)
      router.refresh()
    } catch (e: any) {
      setError(e.message)
      setSigning(false)
    }
  }

  const differences = mode === 'store'
    ? storeDifferences(lines.map(l => ({ id: l.id, name: l.product_name, qty: l.qty })), state)
    : []

  const disabledReason = missing > 0
    ? `Остават ${missing} ${missing === 1 ? 'неотметнат ред' : 'неотметнати реда'}`
    : needBoxes ? 'Напишете броя кашони' : undefined

  return (
    <div className="space-y-4 pb-28">
      <ScanNoticeBanner notice={scan.notice} onClose={scan.clearNotice} />
      {lines.length > 0 && (
        <ScanBar
          onScan={scan.handleScan}
          notice={scan.notice}
          onCloseNotice={scan.clearNotice}
          progress={countProgress(scanRows, scan.counts)}
          hint={mode === 'pack'
            ? 'Сканирайте всяка бройка, преди да я сложите в кашона. Редът се отметва сам, когато са всички.'
            : 'Сканирайте всяка пристигнала бройка. Редът се отметва сам, когато са всички.'}
        />
      )}
      <ul className="rounded-lg border bg-white divide-y">
        {lines.map(l => {
          const s = state[l.id]
          return (
            <li key={l.id} className={cn('relative flex flex-col gap-3 px-3 py-3 md:flex-row md:items-center scroll-mt-28', rowTone(s))} data-testid="shipment-row" data-scan-row={l.id}>
              <ScanFlash at={scan.flash?.id === l.id ? scan.flash.at : undefined} />
              <div className="flex flex-1 min-w-0 gap-3">
              <ProductThumb src={l.image} size={40} />
              <div className="flex-1 min-w-0">
                <div className="font-medium leading-tight">{l.product_name}</div>
                <div className="text-xs text-muted-foreground">
                  {l.product_sku ? `${l.product_sku} · ` : ''}цена {formatMoney(l.product_price)}
                  {mode === 'pack' && l.delivery_number != null ? ` · ${formatDeliveryNumber(l.delivery_number)}` : ''}
                  {mode === 'pack' && l.plan_id == null ? ' · от Офис' : ''}
                </div>
                <div className="text-sm">{mode === 'store' && <span className="text-muted-foreground">Изпратени </span>}<span className="font-semibold">{l.qty} бр.</span></div>
                {s?.problem && <ProblemText step={mode} problem={s.problem} expected={l.qty} />}
                <ScanCount
                  count={scan.counts[l.id] ?? 0}
                  expected={l.qty}
                  shortText={mode === 'pack' ? 'В кашона само' : 'Дошли са само'}
                  onUndo={() => scan.undo(l.id)}
                  onShort={s?.problem ? undefined : () => setProblemFor({ line: l, initial: { kind: shortKind, qty: scan.counts[l.id] ?? 0 } })}
                />
              </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 md:justify-end">
                <RowTick state={s} text={mode === 'pack' ? 'В кашона' : 'Получено'} blockedText={s?.problem?.kind === 'partial' ? 'Само част' : 'Не е наред'} label={`${mode === 'pack' ? 'В кашона' : 'Получено'}: ${l.product_name}`} onChange={on => { setRow(l.id, { checked: on }); if (!on) scan.resetRow(l.id) }} />
                <ProblemButton state={s} onOpen={() => setProblemFor({ line: l })} onClear={() => setRow(l.id, { problem: null })} />
              </div>
            </li>
          )
        })}
      </ul>

      <SignBar
        userName={userName}
        summary={done ? checklistSummary(done, units, problems) : 'Нищо не е отметнато'}
        statement={mode === 'pack'
          ? `Тези бройки са в кашоните за ${storeName} (пратка ${formatShipmentNumber(number)}).`
          : storeReceiptStatement(storeName, number)}
        warning={differences.length > 0 ? <StoreDifferencesBox differences={differences} /> : undefined}
        disabled={missing > 0 || needBoxes || signing}
        disabledReason={disabledReason}
        error={error}
        signing={signing}
        onSign={sign}
      >
        {mode === 'pack' && (
          <label className="flex items-center gap-2 text-sm">
            Кашони
            <Input className="w-20" inputMode="numeric" value={boxes} onChange={e => setBoxes(e.target.value.replace(/[^0-9]/g, ''))} aria-label="Брой кашони" />
          </label>
        )}
      </SignBar>

      {problemFor && (
        <ProblemDialog
          step={mode}
          title={problemFor.line.product_name}
          expected={problemFor.line.qty}
          initial={problemFor.initial}
          hint={problemFor.line.plan_id == null && mode === 'pack'
            ? `В пратката са ${problemFor.line.qty} бр. от Офис. Ако слагате по-малко, редът се намалява и останалото си стои в Офис.`
            : `В пратката са ${problemFor.line.qty} бр.`}
          onClose={() => setProblemFor(null)}
          onSave={p => { setRow(problemFor.line.id, { problem: p, checked: false }); setProblemFor(null) }}
        />
      )}
      {lines.length === 0 && (
        <div className="rounded-lg border bg-white"><Empty>Пратката няма редове.</Empty></div>
      )}
      {mode === 'store' && (
        <Note small>
          Стоката вече е в наличността на обекта и се продава. С отметките потвърждавате, че е пристигнала. Ако нещо липсва, натиснете „Не е наред“ и попълнете или колко сте получили, или колко липсват: другото се смята само. Липсващите бройки излизат от наличността, докато админ не реши.
        </Note>
      )}
    </div>
  )
}

/**
 * In the signature dialog: every row that is not all there, with both numbers,
 * so the seller reads once more what will be written before signing.
 */
function StoreDifferencesBox({ differences }: { differences: ReturnType<typeof storeDifferences> }) {
  const missing = differences.reduce((n, d) => n + (d.expected - d.received), 0)
  return (
    <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900" data-testid="sign-differences">
      <p className="font-semibold">Проверете бройките. Ще запишете, че не е дошло всичко ({missing} бр.):</p>
      <ul className="mt-1.5 space-y-1">
        {differences.map(d => (
          <li key={d.id}>
            <span className="font-medium">{d.name}</span>
            <span className="block tabular-nums">{d.text}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-red-800">Тези бройки излизат от наличността на магазина. Ако числото е грешно, натиснете „Назад“ и „Отмени“ на реда.</p>
    </div>
  )
}
