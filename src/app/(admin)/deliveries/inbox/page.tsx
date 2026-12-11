import Link from 'next/link'
import { requireDeliveriesAdmin } from '@/lib/deliveries/page-gate'
import { createAdminClient } from '@/lib/supabase/admin'
import { DeliveriesTabs } from '@/components/deliveries/deliveries-tabs'
import { Empty, Meta, Note, PageHeader } from '@/components/ui/text'
import { cn } from '@/lib/utils'
import { sofiaDateTime } from '@/lib/date-utils'
import { listMessages, searchMessageIds } from '@/lib/inbox/queries'
import { InboxSearch } from '@/components/inbox/inbox-search'
import { loadSettings } from '@/lib/inbox/service'
import { CheckNowButton, AutoRefresh } from '@/components/inbox/inbox-actions'
import { DocChip } from '@/components/inbox/doc-chip'

export const dynamic = 'force-dynamic'

/**
 * „Входящи“: the messages from the documents mailbox, newest first, each with
 * its files and how they were read. Open = something still to do.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ filter?: string; q?: string }> }) {
  await requireDeliveriesAdmin({ adminOnly: true })
  const sp = await searchParams
  const filter = sp.filter === 'all' ? 'all' : 'open'
  const search = String(sp.q ?? '').trim().slice(0, 200)
  const db = createAdminClient()
  let rows: Awaited<ReturnType<typeof listMessages>> = []
  let missing = false
  try {
    rows = search ? await listMessages(db, 'all', await searchMessageIds(db, search)) : await listMessages(db, filter)
  } catch {
    // Before the migration 20261222_inbox_documents the tables are not there.
    missing = true
  }
  const settings = missing ? null : await loadSettings(db)
  const open = filter === 'open' && !search ? rows.length : rows.filter(r => r.status === 'new' || r.status === 'held').length
  const busy = rows.some(r => r.documents.some(d => d.status === 'waiting' || d.status === 'reading'))

  return (
    <div className="max-w-5xl space-y-4">
      <DeliveriesTabs active="inbox" inbox={open} />
      <PageHeader
        title="Входящи документи"
        intro="Фактури, стокови и протоколи от пощата, разчетени и проверени. Доставка се прави след ваша проверка."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border bg-white p-0.5">
              {([['open', 'За обработка'], ['all', 'Всички']] as const).map(([v, label]) => (
                <Link key={v} href={v === 'open' ? '/deliveries/inbox' : '/deliveries/inbox?filter=all'}
                  className={cn('rounded px-3 py-1 text-sm', filter === v && !search ? 'bg-primary text-primary-foreground' : 'text-slate-600 hover:bg-slate-100')}>
                  {label}
                </Link>
              ))}
            </div>
            {!missing && <CheckNowButton />}
          </div>
        }
      />

      {missing && <Note tone="warn">Входящите документи още не са включени в базата (миграция 20261222_inbox_documents).</Note>}
      {settings && !settings.enabled && (
        <Note tone="info">Проверката на пощата е изключена. Включете я в <Link href="/settings?tab=inbox" className="underline">Настройки → Входящ мейл</Link>.</Note>
      )}
      {settings?.enabled && settings.last_check_ok === false && (
        <Note tone="danger">Пощата не се отваря: {settings.last_check_error} <Link href="/settings?tab=inbox" className="underline">Настройки</Link></Note>
      )}
      {settings?.last_check_at && settings.last_check_ok !== false && (
        <Meta>Последна проверка на пощата: {sofiaDateTime(settings.last_check_at)}{settings.address ? ` · ${settings.address}` : ''}</Meta>
      )}
      {busy && <AutoRefresh />}
      {!missing && <InboxSearch initial={search} />}
      {search && <Meta>{rows.length ? `Намерени: ${rows.length}${rows.length >= 100 ? ' (първите 100)' : ''}` : ''}</Meta>}

      {!missing && (rows.length === 0 ? (
        <div className="rounded-lg border bg-white"><Empty>{search ? `Нищо не е намерено за „${search}“.` : filter === 'open' ? 'Няма документи за обработка.' : 'Още няма входящи писма.'}</Empty></div>
      ) : (
        <ul className="divide-y rounded-lg border bg-white">
          {rows.map(m => (
            <li key={m.id}>
              <Link href={`/deliveries/inbox/${m.id}`} className="block px-4 py-3 hover:bg-slate-50">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="min-w-0 break-words font-medium text-slate-900">{m.subject || '(без тема)'}</span>
                  <Meta as="span">{sofiaDateTime(m.received_at ?? m.created_at)}</Meta>
                </div>
                <Meta className="break-all">
                  {m.from_name ? `${m.from_name} · ` : ''}{m.from_email}{m.supplier_name ? ` · ${m.supplier_name}` : ''}
                  {m.status === 'done' ? ' · готово' : m.status === 'ignored' ? ' · скрито' : ''}
                </Meta>
                {m.documents.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.documents.map(d => <DocChip key={d.id} doc={d} />)}
                  </div>
                ) : <Meta className="mt-1 italic">Без прикачени документи</Meta>}
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </div>
  )
}
