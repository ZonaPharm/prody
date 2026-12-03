import { CalendarClock } from 'lucide-react'
import { EXPIRY_TONE, expiryTone, formatExpiry, type LotInStock } from '@/lib/products/lots'
import { cn } from '@/lib/utils'

/**
 * The lots still in stock with their expiry date, soonest first; nothing at all when
 * no delivery line of the product has a lot or a date. Red: past the date; amber:
 * within 3 months.
 *
 * compact: the catalogue card (the soonest lot, and how many more); else the product
 * page (every lot, with the stores that hold it).
 */
export function LotsInStock({ lots, today, compact }: { lots: LotInStock[]; today: string; compact?: boolean }) {
  if (lots.length === 0) return null

  if (compact) {
    const first = lots[0]
    const tone = first.expiry_date ? expiryTone(first.expiry_date, today) : 'ok'
    return (
      <div className={cn('flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-1 text-[11px] leading-tight', EXPIRY_TONE[tone].box, EXPIRY_TONE[tone].text)}
        title={lots.map(l => `${l.lot_number ? `Партида ${l.lot_number}` : 'Без партида'}${l.expiry_date ? `, годен до ${formatExpiry(l.expiry_date)}` : ''}: ${l.qty} бр.`).join('\n')}>
        <CalendarClock className="h-3 w-3 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          {first.expiry_date ? <>Годен до <b className="font-semibold">{formatExpiry(first.expiry_date)}</b></> : null}
          {first.expiry_date && first.lot_number ? ' · ' : ''}
          {first.lot_number ? <>Партида {first.lot_number}</> : null}
        </span>
        {lots.length > 1 && <span className="ml-auto shrink-0 pl-1 font-medium">+{lots.length - 1} още</span>}
      </div>
    )
  }

  return (
    <ul className="grid grid-cols-1 gap-2">
      {lots.map(l => {
        const tone = l.expiry_date ? expiryTone(l.expiry_date, today) : 'ok'
        return (
          <li key={`${l.lot_number}|${l.expiry_date}`} className={cn('min-w-0 rounded-md border px-3 py-2 text-sm', EXPIRY_TONE[tone].box)}>
            <div className={cn('flex flex-wrap items-baseline justify-between gap-x-2', EXPIRY_TONE[tone].text)}>
              <span className="font-semibold">
                {l.expiry_date ? `Годен до ${formatExpiry(l.expiry_date)}` : 'Без срок'}
                {tone !== 'ok' && <span className="ml-1 font-normal">({EXPIRY_TONE[tone].word})</span>}
              </span>
              <span className="tabular-nums">{l.qty} бр.</span>
            </div>
            <div className="text-xs text-muted-foreground">
              {l.lot_number ? `Партида ${l.lot_number}` : 'Без партида'} · {l.stores.map(s => `${s.store_name} ${s.qty}`).join(', ')}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
