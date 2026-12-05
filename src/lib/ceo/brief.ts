/**
 * The CEO's morning brief, the pure parts: „кой какво е подавал“ since yesterday
 * morning, in a few words per person. brief-data.ts reads the rows.
 */

export type ActKind = 'request' | 'signal' | 'leave' | 'received' | 'labelled' | 'packed' | 'sent' | 'accepted'

export const ACT_ORDER: ActKind[] = ['request', 'leave', 'signal', 'received', 'labelled', 'packed', 'sent', 'accepted']

const WORDS: Record<ActKind, [string, string]> = {
  request: ['заявка', 'заявки'],
  leave: ['молба за отпуск', 'молби за отпуск'],
  signal: ['сигнал „Не е наред“', 'сигнала „Не е наред“'],
  received: ['приета доставка', 'приети доставки'],
  labelled: ['етикет', 'етикета'],
  packed: ['опакована пратка', 'опаковани пратки'],
  sent: ['изпратена пратка', 'изпратени пратки'],
  accepted: ['приета пратка в магазина', 'приети пратки в магазина'],
}

export const actWord = (kind: ActKind, n: number) => `${n} ${n === 1 ? WORDS[kind][0] : WORDS[kind][1]}`

/** One thing a person did: `n` is 1 unless it counts units (labels). */
export type Act = { user_id: string | null; kind: ActKind; n?: number }

export type PersonActs = { userId: string; total: number; acts: { kind: ActKind; n: number }[]; text: string }

/** Per person, the most active first; „3 заявки, 1 сигнал „Не е наред““. */
export function whoDidWhat(acts: Act[]): PersonActs[] {
  const by = new Map<string, Map<ActKind, number>>()
  for (const a of acts) {
    if (!a.user_id) continue
    const m = by.get(a.user_id) ?? new Map<ActKind, number>()
    m.set(a.kind, (m.get(a.kind) ?? 0) + (a.n ?? 1))
    by.set(a.user_id, m)
  }
  return [...by].map(([userId, m]) => {
    const list = ACT_ORDER.filter(k => (m.get(k) ?? 0) > 0).map(k => ({ kind: k, n: m.get(k)! }))
    // Labels count units: one delivery is many labels, so they weigh as one thing.
    const total = list.reduce((s, x) => s + (x.kind === 'labelled' ? 1 : x.n), 0)
    return { userId, total, acts: list, text: list.map(x => actWord(x.kind, x.n)).join(', ') }
  }).sort((a, b) => b.total - a.total)
}

/** How many of each kind, for the line above the list. */
export function actTotals(acts: Act[]): Partial<Record<ActKind, number>> {
  const out: Partial<Record<ActKind, number>> = {}
  for (const a of acts) out[a.kind] = (out[a.kind] ?? 0) + (a.n ?? 1)
  return out
}

const dayOf = (at: string) => new Date(at).toLocaleDateString('sv-SE', { timeZone: 'Europe/Sofia' })
const timeOf = (at: string) => new Date(at).toLocaleTimeString('bg-BG', { timeZone: 'Europe/Sofia', hour: 'numeric', minute: '2-digit' })

/** „Напомнено днес в 7:00, сутрешното · 3 пъти“, or null when never. */
export function remindedText(r: { at: string; auto: boolean; count: number } | null, today: string, yesterday: string): string | null {
  if (!r) return null
  const day = dayOf(r.at)
  const when = day === today ? 'днес' : day === yesterday ? 'вчера' : `на ${day.slice(8, 10)}.${day.slice(5, 7)}`
  const times = r.count > 1 ? ` · ${r.count} пъти досега` : ''
  return `Напомнено ${when} в ${timeOf(r.at)}${r.auto ? ', сутрешното' : ', ръчно'}${times}`
}

/**
 * „Свободни сега“: active people with nothing on their name — no task taken
 * with „Поемам“, no trip to drive, no task the CEO gave. The CEO is left out.
 */
export function freePeople<P extends { id: string; active: boolean; roles?: string[] | null; role?: string | null }>(
  people: P[], busy: Set<string>,
): P[] {
  return people.filter(p => p.active && !busy.has(p.id) && !(p.roles ?? []).includes('ceo'))
}
