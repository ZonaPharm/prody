'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Globe, Printer, Tag, Truck, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Empty, Hint, Meta, Note, PageHeader, SectionTitle } from '@/components/ui/text'
import { showNextStep } from '@/components/next-step/next-step'
import { formatMoney } from '@/lib/deliveries/format'
import { sofiaDateTime as formatDateTime } from '@/lib/date-utils'
import { MODE_TEXT, storeLine, type Item, type Mode } from '@/lib/price-changes/model'
import type { ChangeMeta, PricePageData } from '@/lib/price-changes/page-data'
import { cn } from '@/lib/utils'

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error || 'Не можа да се запише')
  return d
}

const units = (list: Item[]) => list.reduce((s, i) => s + i.units, 0)

function byStore(list: Item[]): [string, Item[]][] {
  const m = new Map<string, Item[]>()
  for (const i of [...list].sort((a, b) => Number(b.warehouse) - Number(a.warehouse) || a.store.localeCompare(b.store, 'bg'))) {
    m.set(i.store, [...(m.get(i.store) ?? []), i])
  }
  return [...m.entries()]
}

function Prices({ oldPrice, newPrice, className }: { oldPrice: number | null; newPrice: number | null; className?: string }) {
  const up = oldPrice != null && newPrice != null && newPrice > oldPrice
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-x-1.5', className)}>
      <span className="text-slate-500 line-through">{formatMoney(oldPrice)}</span>
      <span>→</span>
      <span className={cn('font-semibold', up ? 'text-red-700' : 'text-emerald-700')}>{formatMoney(newPrice)}</span>
    </span>
  )
}

function useAct() {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не можа да се запише')
    } finally {
      setBusy(null)
    }
  }
  return { busy, error, run }
}

/**
 * „Смени на цени“ (Владимир, 11.12): what a price change asks of each person.
 * Seller: the new prices with „Разбрах“, labels to swap („Сменени“), labels on
 * the way. Офис: labels to print, to send, its own to swap. Admins and the CEO:
 * every change of the last 30 days with each location's progress and the labels
 * choice. Phone first: one column of cards.
 */
export function PriceBoard({ data }: { data: PricePageData }) {
  const { busy, error, run } = useAct()
  const open = data.items.filter(i => i.open && i.status === 'applied')
  const seller = data.area === 'seller'

  const ack = open.filter(i => i.ackMine)
  const swapHere = open.filter(i => i.step === 'swap' && !i.warehouse)
  const coming = open.filter(i => !i.warehouse && (i.step === 'print' || i.step === 'send'))
  const print = open.filter(i => i.step === 'print')
  const send = open.filter(i => i.step === 'send')
  const swapOffice = open.filter(i => i.step === 'swap' && i.warehouse)
  const office = !seller && (data.office || data.admin)

  const rows = (action: 'printed' | 'sent' | 'done', list: Item[], extra: Record<string, unknown> = {}) =>
    post('/api/price-changes/rows', { action, row_ids: list.map(i => i.rowId), ...extra })

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title={seller ? `Нови цени${data.store ? ` · ${data.store.name}` : ''}` : 'Смени на цени'}
        intro={seller
          ? 'Когато цената на продукт се смени, касата продава на новата веднага. Тук потвърждавате, че знаете, и сменяте етикетите, щом дойдат от Офиса.'
          : 'При смяна на цена всеки обект с бройки получава известие. Ако са поръчани нови етикети, Офисът ги печата и ги праща до магазините.'}
      />
      {data.missing && <Note tone="warn">Функцията още не е включена в базата.</Note>}
      {error && <Note tone="danger">{error}</Note>}

      {seller && (
        <>
          <section className="space-y-2">
            <SectionTitle count={ack.length ? `${ack.length}` : undefined}>Нови цени за потвърждаване</SectionTitle>
            {ack.length === 0 ? <Empty>Няма нови цени за потвърждаване.</Empty> : (
              <div className="rounded-lg border bg-white">
                <ul className="divide-y">
                  {ack.map(i => (
                    <li key={i.rowId} className="p-3">
                      <p className="font-medium break-words">{i.name}</p>
                      <Prices oldPrice={i.oldPrice} newPrice={i.newPrice} className="text-sm" />
                      <p className="mt-0.5 text-sm text-slate-700">{storeLine(i)}</p>
                      <Meta>При вас имаше {i.units} бр. · {formatDateTime(i.changedAt)}</Meta>
                    </li>
                  ))}
                </ul>
                <div className="border-t p-3">
                  <Button className="h-11 w-full sm:w-auto" disabled={!!busy}
                    onClick={() => run('ack', async () => { await post('/api/price-changes/ack', { row_ids: ack.map(i => i.rowId) }) })}>
                    <Check className="mr-1.5 h-4 w-4" />{busy === 'ack' ? 'Записва…' : 'Разбрах'}
                  </Button>
                </div>
              </div>
            )}
          </section>

          {swapHere.length > 0 && (
            <section className="space-y-2">
              <SectionTitle count={`${units(swapHere)} бр.`}>Сменете етикетите</SectionTitle>
              <Hint small>Новите етикети са изпратени от Офиса. Залепете ги върху старите. Ако някой продукт вече е продаден, натиснете „Сменени“ за него.</Hint>
              <ul className="space-y-2">
                {swapHere.map(i => (
                  <li key={i.rowId} className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium break-words">{i.name}</p>
                      <p className="text-sm">{i.units} бр. · нова цена <b>{formatMoney(i.newPrice)}</b></p>
                      <Meta>{i.sentHow === 'shipment' ? 'Идват с пратката' : 'Изпратени отделно'}</Meta>
                    </div>
                    <Button className="h-11" disabled={!!busy}
                      onClick={() => run(`done-${i.rowId}`, async () => {
                        await rows('done', [i])
                        showNextStep({ kind: 'price-swapped', title: 'Етикетите са сменени', done: `${i.name}: ${i.units} бр. с новата цена.`, next: [], expected: null })
                      })}>
                      {busy === `done-${i.rowId}` ? 'Записва…' : 'Сменени'}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {coming.length > 0 && (
            <section className="space-y-2">
              <SectionTitle>Идват нови етикети</SectionTitle>
              <ul className="space-y-1 rounded-lg border bg-white p-3 text-sm">
                {coming.map(i => (
                  <li key={i.rowId}>{i.name}: {i.units} бр. · {i.step === 'print' ? 'Офисът ги печата' : 'отпечатани, тръгват с пратка'}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {!seller && <Approvals data={data} busy={busy} run={run} />}
      {!seller && <OldUnits items={open} />}

      {office && (
        <>
          <section id="print" className="space-y-2 scroll-mt-20">
            <SectionTitle count={print.length ? `${units(print)} бр.` : undefined}>За печат</SectionTitle>
            {print.length === 0 ? <Empty>Няма нови цени за печат.</Empty> : (
              <>
                <Hint small>„Печатай“ отваря листовете с етикети: пълен етикет или „Само цена“, според продукта. Печатът не отбелязва нищо: след него натиснете „Отпечатани“.</Hint>
                {byStore(print).map(([store, list]) => (
                  <div key={store} className="rounded-lg border bg-white">
                    <div className="flex flex-wrap items-center gap-2 border-b p-3">
                      <p className="flex-1 font-medium">{store}{list[0].warehouse ? ' (за Офиса)' : ''} · {units(list)} бр.</p>
                      <Button asChild variant="outline" className="h-10">
                        <a href={`/print/labels?prices=${list.map(i => i.rowId).join(',')}`} target="_blank" rel="noopener"><Printer className="mr-1.5 h-4 w-4" />Печатай</a>
                      </Button>
                      <Button className="h-10" disabled={!!busy}
                        onClick={() => run(`print-${store}`, async () => {
                          await rows(list[0].warehouse ? 'done' : 'printed', list)
                          showNextStep(list[0].warehouse
                            ? { kind: 'price-printed', title: 'Етикетите в Офиса са сменени', done: `${units(list)} бр. с новата цена.`, next: [], expected: null }
                            : {
                                kind: 'price-printed', title: `Етикетите за ${store} са отпечатани`, done: `${units(list)} бр.`,
                                next: [
                                  { who: 'Офис', what: `слага ги в най-близката пратка до ${store} (при опаковането) или ги праща отделно`, you: true },
                                  { who: `Продавачите в ${store}`, what: 'ги сменят и натискат „Сменени“' },
                                ],
                                expected: 'Сложете етикетите при стоката за този магазин.',
                              })
                        })}>
                        {busy === `print-${store}` ? 'Записва…' : list[0].warehouse ? 'Отпечатани и сменени' : 'Отпечатани'}
                      </Button>
                    </div>
                    <ul className="divide-y text-sm">
                      {list.map(i => (
                        <li key={i.rowId} className="flex flex-wrap gap-x-3 px-3 py-2">
                          <span className="min-w-0 flex-1 break-words">{i.name}</span>
                          <span>{i.units} бр. · <b>{formatMoney(i.newPrice)}</b>{i.labelKind === 'price' ? ' · само цена' : ''}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </>
            )}
          </section>

          {send.length > 0 && (
            <section id="send" className="space-y-2 scroll-mt-20">
              <SectionTitle count={`${units(send)} бр.`}>За изпращане</SectionTitle>
              <Hint small>Най-лесно: при опаковането на пратка до магазина Prody ще ви напомни да ги сложите. Ако тръгват по друг начин, „Изпратени отделно“.</Hint>
              {byStore(send).map(([store, list]) => (
                <div key={store} className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium"><Truck className="mr-1 inline h-4 w-4" />{store} · {units(list)} бр.</p>
                    <Meta>{list.map(i => i.name).join(', ')}</Meta>
                  </div>
                  <Button variant="outline" className="h-10" disabled={!!busy}
                    onClick={() => run(`send-${store}`, async () => {
                      await rows('sent', list)
                      showNextStep({
                        kind: 'price-sent', title: `Етикетите за ${store} са изпратени`,
                        next: [{ who: `Продавачите в ${store}`, what: 'ги сменят и натискат „Сменени“' }], expected: null,
                      })
                    })}>
                    {busy === `send-${store}` ? 'Записва…' : 'Изпратени отделно'}
                  </Button>
                </div>
              ))}
            </section>
          )}

          {swapOffice.length > 0 && (
            <section id="office" className="space-y-2 scroll-mt-20">
              <SectionTitle count={`${units(swapOffice)} бр.`}>Сменете в Офиса</SectionTitle>
              {swapOffice.map(i => (
                <div key={i.rowId} className="flex flex-wrap items-center gap-2 rounded-lg border bg-white p-3">
                  <p className="min-w-0 flex-1 break-words">{i.name}: {i.units} бр. · <b>{formatMoney(i.newPrice)}</b></p>
                  <Button className="h-10" disabled={!!busy} onClick={() => run(`done-${i.rowId}`, async () => { await rows('done', [i]) })}>Сменени</Button>
                </div>
              ))}
            </section>
          )}
        </>
      )}

      <History data={data} busy={busy} run={run} />
    </div>
  )
}

const STEP_TEXT: Record<Item['step'], string> = {
  none: '',
  print: 'за печат',
  send: 'отпечатани',
  swap: 'изпратени',
  done: 'сменени',
}

type Run = (k: string, fn: () => Promise<void>) => Promise<void>

function ModeBadge({ c }: { c: Pick<ChangeMeta, 'mode' | 'labelKind' | 'status'> }) {
  const text = c.labelKind === 'none' ? 'без етикет' : c.mode ? MODE_TEXT[c.mode].short : 'не е избрано'
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-xs',
      !c.mode && c.labelKind !== 'none' ? 'bg-amber-100 text-amber-800'
        : c.mode === 'labels' ? 'bg-sky-100 text-sky-800'
        : c.mode === 'sellout' ? 'bg-violet-100 text-violet-800'
        : c.mode === 'now' ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-600')}>
      <Tag className="mr-1 inline h-3 w-3" />{text}
    </span>
  )
}

const STATUS_TEXT: Record<ChangeMeta['status'], string> = {
  waiting: 'чака CEO',
  applied: 'в сила',
  rejected: 'отказана',
  cancelled: 'заменена',
}

/** Proposals waiting for the CEO: approve or reject (the CEO); the others see them waiting. */
function Approvals({ data, busy, run }: { data: PricePageData; busy: string | null; run: Run }) {
  const waiting = data.changes.filter(c => c.status === 'waiting')
  const [note, setNote] = useState<Record<string, string>>({})
  if (!waiting.length) return null
  const decide = (c: ChangeMeta, decision: 'approve' | 'reject') => run(`${decision}-${c.id}`, async () => {
    await post('/api/price-changes/decide', { change_id: c.id, decision, note: note[c.id] || null })
    showNextStep(decision === 'approve'
      ? {
          kind: 'price-approved', title: 'Новата цена е в сила', done: `${c.name}: ${formatMoney(c.newPrice)}.`,
          next: [
            { who: 'Продавачите', what: 'виждат новата цена в касата и натискат „Разбрах“' },
            ...(c.mode === 'labels' ? [{ who: 'Офис', what: 'печата новите етикети и ги праща' }] : []),
            ...(c.mode === 'sellout' ? [{ who: 'Касата', what: 'продава старите бройки на старата цена, докато свършат' }] : []),
          ],
          expected: null,
        }
      : { kind: 'price-rejected', title: 'Цената остава старата', done: c.name, next: [], expected: null })
  })
  return (
    <section id="approve" className="space-y-2 scroll-mt-20">
      <SectionTitle count={`${waiting.length}`}>{data.ceo ? 'За одобрение' : 'Чакат одобрение от CEO'}</SectionTitle>
      {!data.ceo && <Hint small>Докато CEO не одобри, касата продава на старата цена.</Hint>}
      <ul className="space-y-2">
        {waiting.map(c => (
          <li key={c.id} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3">
            <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
              <div className="min-w-0 flex-1">
                <Link href={`/catalog/${c.productId}`} className="font-medium break-words hover:underline">{c.name}</Link>
                <Prices oldPrice={c.oldPrice} newPrice={c.newPrice} className="text-sm" />
                <Meta>{formatDateTime(c.changedAt)}{c.changedBy ? ` · предлага ${c.changedBy}` : ''}</Meta>
              </div>
              <ModeBadge c={c} />
            </div>
            {c.mode && <p className="mt-1 text-sm text-slate-700">{MODE_TEXT[c.mode].detail}</p>}
            {c.note && <p className="mt-1 text-sm italic text-slate-700">„{c.note}“</p>}
            {c.unitsNow && c.unitsNow.length > 0 && (
              <Meta className="mt-1">Сега: {c.unitsNow.map(u => `${u.store} ${u.units} бр.`).join(', ')}</Meta>
            )}
            {data.ceo && (
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
                <Button className="h-10" disabled={!!busy} onClick={() => decide(c, 'approve')}>
                  <Check className="mr-1.5 h-4 w-4" />{busy === `approve-${c.id}` ? 'Записва…' : 'Одобри'}
                </Button>
                <Input className="h-10 min-w-0 flex-1 sm:max-w-xs" placeholder="Причина при отказ (по желание)" maxLength={500}
                  value={note[c.id] ?? ''} onChange={e => setNote(n => ({ ...n, [c.id]: e.target.value }))} />
                <Button variant="outline" className="h-10" disabled={!!busy} onClick={() => decide(c, 'reject')}>
                  <X className="mr-1.5 h-4 w-4" />{busy === `reject-${c.id}` ? 'Записва…' : 'Откажи'}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * „Бройки със стара цена“: per location, the units still with the old price on them.
 * Red: the sticker says another price than the till; violet: sold at the old price
 * until they run out („до изчерпване“).
 */
export function OldUnits({ items, title = 'Бройки със стара цена' }: { items: Item[]; title?: string }) {
  const list = items.filter(i => (i.left ?? 0) > 0 && i.labelKind !== 'none' && i.step !== 'done')
  if (!list.length) return null
  const wrong = (i: Item) => !(i.mode === 'sellout' && !i.warehouse)
  const bad = list.filter(wrong).reduce((s, i) => s + (i.left ?? 0), 0)
  return (
    <section className="space-y-2">
      <SectionTitle count={bad ? `${bad} бр. с грешен етикет` : undefined}>{title}</SectionTitle>
      <div className="overflow-x-auto rounded-lg border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs text-slate-500">
            <tr><th className="px-3 py-2">Продукт</th><th className="px-3 py-2">Обект</th><th className="px-3 py-2 text-right">Бр.</th><th className="px-3 py-2">Етикет / каса</th></tr>
          </thead>
          <tbody className="divide-y">
            {list.map(i => (
              <tr key={i.rowId}>
                <td className="px-3 py-2 break-words">{i.name}</td>
                <td className="px-3 py-2">{i.store}</td>
                <td className="px-3 py-2 text-right tabular-nums">{i.left}</td>
                <td className={cn('px-3 py-2', wrong(i) ? 'text-red-700' : 'text-violet-800')}>
                  {formatMoney(i.oldPrice)} / {wrong(i) ? formatMoney(i.newPrice) : `${formatMoney(i.oldPrice)} до изчерпване`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function History({ data, busy, run }: { data: PricePageData; busy: string | null; run: Run }) {
  const seller = data.area === 'seller'
  const items = new Map<string, Item[]>()
  for (const i of data.items) items.set(i.changeId, [...(items.get(i.changeId) ?? []), i])
  const list = data.changes.filter(c => c.closedReason !== 'reverted' && c.status !== 'waiting' && (!seller || items.has(c.id)))
  return (
    <section id="changes" className="space-y-2 scroll-mt-20">
      <SectionTitle>Последни смени</SectionTitle>
      {list.length === 0 ? <Empty>Няма смени на цени през последните 30 дни.</Empty> : (
        <ul className="space-y-2">
          {list.map(c => <ChangeCard key={c.id} c={c} rows={items.get(c.id) ?? []} data={data} busy={busy} run={run} />)}
        </ul>
      )}
    </section>
  )
}

const MODES: Mode[] = ['labels', 'sellout', 'now']

function ChangeCard({ c, rows, data, busy, run }: { c: ChangeMeta; rows: Item[]; data: PricePageData; busy: string | null; run: Run }) {
  const seller = data.area === 'seller'
  const shops = rows.filter(r => !r.warehouse)
  const canChoose = data.admin && !seller && c.status === 'applied' && c.open && !c.started && c.labelKind !== 'none' && rows.length > 0
  const choose = (mode: Mode) => run(`mode-${c.id}`, async () => { await post('/api/price-changes/mode', { change_id: c.id, mode }) })
  return (
    <li className={cn('rounded-lg border bg-white p-3', (!c.open || c.status !== 'applied') && 'opacity-70')}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          {seller ? <p className="font-medium break-words">{c.name}</p>
            : <Link href={`/catalog/${c.productId}`} className="font-medium break-words hover:underline">{c.name}</Link>}
          <Prices oldPrice={c.oldPrice} newPrice={c.newPrice} className="text-sm" />
          <Meta>
            {formatDateTime(c.changedAt)}{c.changedBy ? ` · ${c.changedBy}` : ''}{c.approvedBy ? ` · одобри ${c.approvedBy}` : ''}
            {c.status !== 'applied' ? ` · ${STATUS_TEXT[c.status]}` : !c.open ? ' · цената е сменена отново' : ''}
          </Meta>
          {c.status === 'rejected' && c.note && <Meta>Причина: {c.note}</Meta>}
          {c.stickerSaid != null && !seller && (
            <Meta>{c.stickerSaid ? '„Готов“, цената е залепена отделно: следи се като „Само цена“.' : '„Готов“, на бройките няма цена: сменя се само в касата.'}</Meta>
          )}
        </div>
        {!seller && <ModeBadge c={c} />}
      </div>

      {c.status === 'applied' && (rows.length === 0 ? <Meta className="mt-1">Нямаше бройки в обектите.</Meta> : (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {[...rows].sort((a, b) => Number(b.warehouse) - Number(a.warehouse) || a.store.localeCompare(b.store, 'bg')).map(r => {
            const acked = r.ackedBy.length > 0
            const done = r.step === 'done'
            return (
              <li key={r.rowId} title={r.ackedBy.length ? `Разбрах: ${r.ackedBy.join(', ')}` : undefined}
                className={cn('rounded-md border px-2 py-1 text-xs',
                  done ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : r.warehouse || acked ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-amber-200 bg-amber-50 text-amber-800')}>
                <b>{seller ? 'При вас' : r.store}</b> {r.units} бр.
                {!r.warehouse && <> · {acked ? `разбрали: ${r.ackedBy.length}` : 'не е видяно'}</>}
                {STEP_TEXT[r.step] && <> · {STEP_TEXT[r.step]}</>}
                {(r.left ?? 0) > 0 && c.open && <> · стара цена: {r.left} бр.</>}
              </li>
            )
          })}
        </ul>
      ))}
      {!seller && shops.some(r => r.ackedBy.length) && (
        <Meta className="mt-1">Разбрах: {shops.filter(r => r.ackedBy.length).map(r => `${r.store} (${r.ackedBy.join(', ')})`).join('; ')}</Meta>
      )}

      {canChoose && (
        <div className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2">
          <span className="text-sm">{c.mode ? 'Смени избора:' : 'Какво става с етикетите?'}</span>
          {MODES.map(m => (
            <Button key={m} size="sm" variant={c.mode === m ? 'default' : 'outline'} disabled={!!busy || c.mode === m} onClick={() => choose(m)}>
              {MODE_TEXT[m].title}
            </Button>
          ))}
        </div>
      )}
      {!seller && c.site && c.status === 'applied' && (
        <Meta className="mt-1"><Globe className="mr-1 inline h-3 w-3" />Продуктът е в сайта: <Link href={`/catalog/${c.productId}`} className="underline">проверете цената там</Link>.</Meta>
      )}
    </li>
  )
}
