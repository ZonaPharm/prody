import { CARRIER_NAME, isCarrier } from '@/lib/deliveries/carriers'
import { shortTime, whenText } from '@/lib/deliveries/notify-text'

/**
 * How a courier trip reaches the courier, in words (pure, tested in handover.test.ts):
 *   "Занасяме в офис Еконт София – Център, утре 10:00–12:00"
 *   "Еконт идва в Офис утре 13:00–17:00"
 */

export type HandoverMode = 'dropoff' | 'pickup'

export type Handover = {
  mode: HandoverMode | string | null
  date: string | null
  from: string | null
  to: string | null
  office?: string | null
}

export function hoursText(from: string | null | undefined, to: string | null | undefined): string {
  const a = shortTime(from)
  const b = shortTime(to)
  if (a && b) return `${a}–${b}`
  if (a) return `от ${a}`
  if (b) return `до ${b}`
  return ''
}

function whenPart(h: Handover, today?: string): string {
  const day = h.date ? (today ? whenText(h.date, null, today) : h.date) : ''
  return [day, hoursText(h.from, h.to)].filter(Boolean).join(' ')
}

export function handoverText(h: Handover, carrier?: string | null, today?: string): string {
  const name = isCarrier(carrier) ? CARRIER_NAME[carrier] : 'куриера'
  const when = whenPart(h, today)
  if (h.mode === 'dropoff') {
    return `Занасяме в ${h.office ? `офис ${h.office}` : `офис на ${name}`}${when ? `, ${when}` : ''}`
  }
  if (h.mode === 'pickup') {
    return `${isCarrier(carrier) ? name : 'Куриерът'} идва в Офис${when ? ` ${when}` : ''}`
  }
  return 'Предаването не е избрано'
}

/** What is still missing before the boxes can go: "", or "изберете офис и ден". */
export function handoverMissing(h: Handover & { person?: string | null }): string[] {
  const out: string[] = []
  if (!h.mode) return ['как стига до куриера']
  if (h.mode === 'dropoff' && !h.office) out.push('офис')
  if (!h.date) out.push('ден')
  if (h.mode === 'pickup' && (!h.from || !h.to)) out.push('часове')
  if (!h.person) out.push('кой отговаря')
  return out
}
