import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { Fold } from '@/components/ui/fold'
import { Meta, Note } from '@/components/ui/text'
import { formatMoney } from '@/lib/deliveries/format'
import { MODE_TEXT, type OldSummary } from '@/lib/price-changes/model'
import { cn } from '@/lib/utils'

const SHOW = 12

/**
 * „Бройки със стара цена“ on „Развитие“ (Владимир, 11.12): what is still in
 * circulation at the old price, where and how many, and the proposals waiting for
 * the CEO. Red: the sticker shows a price the till no longer charges. Violet: sold
 * at the old price on purpose („До изчерпване“).
 */
export function OldPriceBox({ data }: { data: { summary: OldSummary; waiting: number } | null | undefined }) {
  // undefined: failed to load; null: the migration has not run yet (nothing to show).
  if (data === null) return null
  if (data === undefined) {
    return (
      <Fold id="ceo-old-prices" title="Бройки със стара цена">
        <div className="p-3 sm:p-4"><Note tone="warn">Смените на цени не се заредиха. Опреснете страницата.</Note></div>
      </Fold>
    )
  }
  const { summary: s, waiting } = data
  const count = [
    waiting ? `${waiting} чакат одобрение` : null,
    s.wrong.units ? `${s.wrong.units} бр. със стар етикет` : null,
    s.sellout.units ? `${s.sellout.units} бр. до изчерпване` : null,
  ].filter(Boolean).join(' · ') || 'няма'
  return (
    <Fold id="ceo-old-prices" title="Бройки със стара цена" count={count} defaultOpen={waiting > 0 || s.wrong.units > 0}
      hint="Къде има бройки с етикет на старата цена и колко, след смяна на цена.">
      <div className="space-y-3 p-3 sm:p-4">
        {waiting > 0 && (
          <Link href="/price-changes#approve" className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900 hover:bg-amber-100">
            <span className="font-medium">{waiting === 1 ? '1 нова цена чака одобрение' : `${waiting} нови цени чакат одобрение`}</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden />
          </Link>
        )}
        {s.lines.length === 0 ? (
          <Note tone="success">Няма бройки със стара цена.</Note>
        ) : (
          <>
            <ul className="grid grid-cols-2 gap-2">
              <li className="rounded-lg border border-red-200 bg-red-50 p-3 text-red-900">
                <p className="text-xs font-semibold uppercase tracking-wide">Стар етикет, нова цена в касата</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{s.wrong.products} прод. · {s.wrong.units} бр.</p>
              </li>
              <li className="rounded-lg border border-violet-200 bg-violet-50 p-3 text-violet-900">
                <p className="text-xs font-semibold uppercase tracking-wide">До изчерпване, на старата цена</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{s.sellout.products} прод. · {s.sellout.units} бр.</p>
              </li>
            </ul>
            <ul className="divide-y rounded-lg border">
              {s.lines.slice(0, SHOW).map(l => (
                <li key={l.rowId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 break-words">
                    <Link href={`/catalog/${l.productId}`} className="font-medium hover:underline">{l.name}</Link>
                    <span className="text-slate-500"> · {l.store}</span>
                  </span>
                  <span className={cn('tabular-nums', l.wrong ? 'text-red-700' : 'text-violet-700')}>
                    {l.left} бр. · {formatMoney(l.oldPrice)} → {formatMoney(l.newPrice)}
                  </span>
                  <Meta className="w-full">{l.mode ? MODE_TEXT[l.mode].title : 'Без избор'}</Meta>
                </li>
              ))}
            </ul>
            {s.lines.length > SHOW && <Meta>Още {s.lines.length - SHOW} реда в „Смени на цени“.</Meta>}
          </>
        )}
        <Link href="/price-changes" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
          Всички смени на цени <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </Fold>
  )
}
