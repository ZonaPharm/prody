import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Fold } from '@/components/ui/fold'
import { Hint, Meta, Note } from '@/components/ui/text'
import { bucketOf, daysText, itemDateText, summarize, type SummaryBucket } from '@/lib/expiry/expiry'
import type { CeoExpiryRow } from '@/lib/expiry/expiry-data'
import { cn } from '@/lib/utils'

const eur = (v: number) => `${Math.round(v).toLocaleString('bg-BG')} €`

const BUCKETS: { key: SummaryBucket; title: string; tone: string }[] = [
  { key: 'expired', title: 'Изтекъл срок', tone: 'border-red-200 bg-red-50 text-red-900' },
  { key: 'noDate', title: 'Без въведен срок', tone: 'border-red-200 bg-red-50 text-red-900' },
  { key: 'urgent', title: 'До 30 дни', tone: 'border-amber-300 bg-amber-50 text-amber-900' },
  { key: 'soon', title: 'До 60 дни', tone: 'border-slate-200 bg-slate-50 text-slate-800' },
]

/**
 * „Срок на годност“ on „Развитие“: how much is near its date or past, in units
 * and at purchase cost, then by store and product. Where a store will not sell
 * a product in time and another sells it, it says which one.
 */
export function ExpiryBox({ rows }: { rows: CeoExpiryRow[] | null }) {
  if (rows === null) {
    return (
      <Fold id="ceo-expiry" title="Срок на годност">
        <div className="p-3 sm:p-4"><Note tone="warn">Сроковете не се заредиха. Опреснете страницата.</Note></div>
      </Fold>
    )
  }
  const s = summarize(rows)
  const bad = s.expired.products + s.noDate.products
  const count = rows.length === 0
    ? 'нищо до 60 дни'
    : [bad ? `${bad} изтекли` : null, s.urgent.products ? `${s.urgent.products} до 30 дни` : null, s.soon.products ? `${s.soon.products} до 60 дни` : null]
      .filter(Boolean).join(' · ')
  const byStore = new Map<string, CeoExpiryRow[]>()
  for (const r of rows) byStore.set(r.store, [...(byStore.get(r.store) ?? []), r])
  const moves = rows.filter(r => r.move)

  return (
    <Fold id="ceo-expiry" title="Срок на годност" count={count}
      hint="Изтеклите и изтичащите до 60 дни продукти по обекти, в бройки и по доставна цена.">
      <div className="space-y-4 p-3 sm:p-4">
        {rows.length === 0 ? (
          <Note tone="success">Няма продукти със срок до 60 дни или изтекъл.</Note>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {BUCKETS.filter(b => s[b.key].products > 0).map(b => (
                <li key={b.key} className={cn('rounded-lg border p-3', b.tone)}>
                  <p className="text-xs font-semibold uppercase tracking-wide">{b.title}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">{s[b.key].products} прод. · {s[b.key].units} бр.</p>
                  <p className="text-sm tabular-nums">{eur(s[b.key].cost)}</p>
                </li>
              ))}
            </ul>
            {moves.length > 0 && (
              <Hint>
                {moves.length === 1 ? '1 продукт ще се продаде' : `${moves.length} продукта ще се продадат`} по-добре в друг обект преди срока. Виж „Къде се продава“ по-долу.
              </Hint>
            )}
            <div className="space-y-2">
              {[...byStore.entries()].map(([store, list]) => (
                <details key={store} className="rounded-lg border">
                  <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm font-semibold text-slate-900">
                    <span>{store}</span>
                    <span className="font-normal text-slate-500">{list.length} · {list.reduce((n, r) => n + r.quantity, 0)} бр. · {eur(list.reduce((n, r) => n + r.cost, 0))}</span>
                  </summary>
                  <ul className="divide-y border-t">
                    {list.map(r => (
                      <li key={`${r.product_id}|${r.expiry_date}|${r.delivery_item_id ?? ''}`} className="space-y-0.5 px-3 py-2 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                          <Link href={`/catalog/${r.product_id}`} className="min-w-0 break-words font-medium text-slate-900 hover:underline">{r.name}</Link>
                          <span className="shrink-0 tabular-nums text-slate-700">{r.quantity} бр. · {eur(r.cost)}</span>
                        </div>
                        <p className={cn(bucketOf(r) === 'urgent' ? 'text-amber-800' : bucketOf(r) === 'soon' ? 'text-slate-600' : 'text-red-700')}>
                          {itemDateText(r)}{r.auto ? '' : ` · ${daysText(r.days)}`}
                        </p>
                        {r.move && (
                          <p className="text-sky-800" data-testid="expiry-move">
                            Къде се продава: {r.move.to_store}, {r.move.sold} бр. за 30 дни. Тук около {r.move.left_over} бр. няма да се продадат навреме.
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              ))}
            </div>
            <Meta>Продавачите и Офис ги виждат в „Задачи“. <Link href="/expiry" className="inline-flex items-center gap-0.5 underline">По обекти<ArrowRight className="h-3 w-3" /></Link></Meta>
          </>
        )}
      </div>
    </Fold>
  )
}
