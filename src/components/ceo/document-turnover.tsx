import Link from 'next/link'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Empty, Meta, Note, SectionTitle } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { fetchAll } from '@/lib/fetch-all'
import { sofiaDate, sofiaToday } from '@/lib/date-utils'
import { documentTurnover, type Money, type TurnoverDoc } from '@/lib/inbox/turnover'

const fmt = (n: number) => n.toLocaleString('bg-BG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const MONTHS = ['яну', 'фев', 'мар', 'апр', 'май', 'юни', 'юли', 'авг', 'сеп', 'окт', 'ное', 'дек']
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

function Cell({ m }: { m: Money }) {
  return (
    <td className="px-3 py-2 text-right tabular-nums">
      {m.count ? <>{fmt(m.gross)}<Meta as="div">{m.count} док. · без ДДС {fmt(m.net)}</Meta></> : <span className="text-slate-400">—</span>}
    </td>
  )
}

/**
 * „Оборот по документи“ on „Развитие“: only the CEO sees it (the page is CEO-only).
 * From the invoices read in Входящи: bought and sold by month, by company, unpaid.
 */
export async function DocumentTurnover({ db }: { db: SupabaseClient<any, any, any> }) {
  let docs: TurnoverDoc[]
  try {
    docs = await fetchAll<TurnoverDoc>(() => (db.from('inbox_documents') as any)
      .select('id, message_id, doc_date, created_at, paid_at, result')
      .in('status', ['read', 'done']).in('doc_kind', ['invoice', 'credit_note'])
      .order('created_at', { ascending: false }).order('id'))
  } catch {
    return <Note tone="info" small>Още няма входящи документи (Входящи в Доставки).</Note>
  }
  const t = documentTurnover(docs, sofiaToday())
  if (!t.months.length) return <Empty>Още няма прочетени фактури.</Empty>
  const bought = t.companies.filter(c => c.side === 'bought').slice(0, 10)
  const sold = t.companies.filter(c => c.side === 'sold').slice(0, 10)
  const unpaidSum = t.unpaid.filter(u => u.side === 'bought').reduce((s, u) => s + u.gross, 0)
  const owedSum = t.unpaid.filter(u => u.side === 'sold').reduce((s, u) => s + u.gross, 0)
  return (
    <div className="space-y-4" data-testid="ceo-document-turnover">
      <Meta>От фактурите и кредитните известия във Входящи (с ДДС; кредитното известие се вади). Между нашите фирми не се брои.{t.unknown ? ` ${t.unknown} фактури без посока не са броени: въведете нашите фирми в Настройки → Входящ мейл.` : ''}</Meta>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-md border bg-white p-3"><Meta>Ние дължим (неплатени получени)</Meta><div className="text-lg font-semibold tabular-nums">{fmt(unpaidSum)}</div></div>
        <div className="rounded-md border bg-white p-3"><Meta>Дължат ни (неплатени наши)</Meta><div className="text-lg font-semibold tabular-nums">{fmt(owedSum)}</div></div>
      </div>
      <div className="overflow-x-auto rounded-md border bg-white">
        <table className="w-full min-w-[420px] text-sm">
          <thead className="bg-slate-50 text-left text-slate-600">
            <tr><th className="px-3 py-2 font-medium">Месец</th><th className="px-3 py-2 text-right font-medium">Купено</th><th className="px-3 py-2 text-right font-medium">Продадено на фирми</th></tr>
          </thead>
          <tbody className="divide-y">
            {t.months.slice(0, 12).map(m => (
              <tr key={m.month}><td className="px-3 py-2">{monthLabel(m.month)}</td><Cell m={m.bought} /><Cell m={m.sold} /></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {([['Доставчици', bought], ['Клиенти (фирми)', sold]] as const).map(([title, list]) => (
          <div key={title} className="space-y-1.5">
            <SectionTitle className="text-sm">{title}</SectionTitle>
            {list.length ? (
              <ul className="divide-y rounded-md border bg-white text-sm">
                {list.map(c => (
                  <li key={c.side + c.name} className="flex flex-wrap justify-between gap-x-3 px-3 py-2">
                    <span className="min-w-0 break-words">{c.name}{c.eik ? <Meta as="span"> · {c.eik}</Meta> : null}</span>
                    <span className="tabular-nums">{fmt(c.gross)}{c.unpaid ? <Meta as="span" className="text-amber-800"> · неплатени {fmt(c.unpaid)}</Meta> : null}</span>
                  </li>
                ))}
              </ul>
            ) : <Meta>Няма.</Meta>}
          </div>
        ))}
      </div>
      {t.unpaid.length > 0 && (
        <div className="space-y-1.5">
          <SectionTitle className="text-sm" count={t.unpaid.length}>Неплатени</SectionTitle>
          <ul className="divide-y rounded-md border bg-white text-sm">
            {t.unpaid.slice(0, 30).map(u => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 py-2">
                <Link href={`/deliveries/inbox/${u.message_id}`} className="min-w-0 break-words hover:underline">
                  {u.side === 'sold' ? 'Наша към ' : ''}{u.name}{u.number ? ` № ${u.number}` : ''}{u.date ? <Meta as="span"> · {sofiaDate(u.date)}</Meta> : null}
                </Link>
                <span className="flex items-center gap-2"><span className="tabular-nums">{fmt(u.gross)}</span>
                  <span className={cn('rounded-full px-2 py-0.5 text-xs', u.overdue ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900')}>{u.text}</span></span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
