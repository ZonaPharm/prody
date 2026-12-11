import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Meta } from '@/components/ui/text'
import { formatMoney } from '@/lib/deliveries/format'
import { sofiaDateTime } from '@/lib/date-utils'
import { MODE_TEXT } from '@/lib/price-changes/model'
import type { ProductPriceChange } from '@/lib/price-changes/data'
import { cn } from '@/lib/utils'

const STATUS: Record<ProductPriceChange['status'], string> = {
  waiting: 'чака одобрение от CEO',
  applied: '',
  rejected: 'отказана',
  cancelled: 'заменена с ново предложение',
}

/** „Смени на цената“ on the product page: who changed it, what happens with the stickers, what is left. */
export function ProductPriceChanges({ changes }: { changes: ProductPriceChange[] }) {
  if (!changes.length) return null
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Смени на цената</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="divide-y">
          {changes.map(c => (
            <li key={c.id} className="py-2 first:pt-0 last:pb-0">
              <p className="text-sm font-medium tabular-nums">{formatMoney(c.oldPrice)} → {formatMoney(c.newPrice)}</p>
              <Meta>
                {sofiaDateTime(c.at)}{c.by ? ` · ${c.by}` : ''}{c.approvedBy ? ` · одобри ${c.approvedBy}` : ''}
                {c.stickerSaid === false ? ' · без цена на бройките' : c.mode ? ` · ${MODE_TEXT[c.mode].title}` : c.status === 'applied' ? ' · без избор за етикетите' : ''}
                {STATUS[c.status] ? ` · ${STATUS[c.status]}` : c.status === 'applied' && !c.open ? ' · сменена отново' : ''}
              </Meta>
              {c.left.length > 0 && (
                <p className="mt-1 text-sm">
                  Със стара цена:{' '}
                  {c.left.map((l, i) => (
                    <span key={l.store} className={cn(l.wrong ? 'text-red-700' : 'text-violet-700')}>
                      {i > 0 ? ', ' : ''}{l.store} {l.units} бр.
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
        <Link href="/price-changes" className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline">Всички смени на цени</Link>
      </CardContent>
    </Card>
  )
}
