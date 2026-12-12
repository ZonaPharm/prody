/** What the „Входящи“ screens read (service key, after the admin gate). */
import type { SupabaseClient } from '@supabase/supabase-js'
import { worstLevel } from './checks'
import { fileKind } from './read'
import type { StoredResult } from './types'

type Db = SupabaseClient<any, any, any>

export type InboxDocSummary = {
  id: string
  file_name: string
  file_kind: string
  status: string
  doc_kind: string | null
  doc_number: string | null
  error: string | null
  level: 'ok' | 'warn' | 'bad' | null
  delivery_id: string | null
  /** Prody can read this kind of file now (a Word file skipped before it could). */
  readable: boolean
  /** Which way the goods go (null: read before 11.12, or not read yet). */
  direction: 'in' | 'out' | 'internal' | 'unknown' | null
}

export type InboxMessageRow = {
  id: string
  from_email: string | null
  from_name: string | null
  subject: string | null
  received_at: string | null
  created_at: string
  status: string
  supplier_name: string | null
  documents: InboxDocSummary[]
}

const DOC_COLS = 'id, file_name, file_kind, mime, storage_path, status, doc_kind, doc_number, error, result, delivery_id, created_at'

function summary(d: any): InboxDocSummary {
  const r = d.result as StoredResult | null
  // The kind is worked out from the name again: Word files are stored as 'other'.
  const kind = fileKind(d.file_name, d.mime ?? '')
  return {
    id: d.id, file_name: d.file_name, file_kind: kind, status: d.status, doc_kind: d.doc_kind, doc_number: d.doc_number,
    error: d.error, level: r?.checks ? worstLevel(r.checks) : null, delivery_id: d.delivery_id,
    readable: kind !== 'other' && !!d.storage_path,
    direction: r?.direction?.value ?? null,
  }
}

/** Words of a search, letters and digits only, for a prefix text search. */
export function searchWords(q: string): string[] {
  return (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length >= 2 || /\d/.test(w)).slice(0, 8)
}

/** `чай:* & 4711:*` — every word, as the start of a word. */
export function tsQuery(words: string[]): string {
  return words.map(w => `${w}:*`).join(' & ')
}

/**
 * Messages that match a search: in a document (number, companies, ЕИК, lines,
 * the text itself; the inbox_documents.search index) or in the subject/sender.
 * Ids only, newest first, at most 100.
 */
export async function searchMessageIds(db: Db, q: string): Promise<string[]> {
  const words = searchWords(q)
  if (!words.length) return []
  const { data: docs } = await (db.from('inbox_documents') as any)
    .select('message_id, created_at').textSearch('search', tsQuery(words), { config: 'simple' })
    .order('created_at', { ascending: false }).limit(200)
  // Subject and sender: every word somewhere in them.
  let mq = (db.from('inbox_messages') as any).select('id, created_at').neq('status', 'ignored')
  for (const w of words) mq = mq.or(`subject.ilike."*${w}*",from_email.ilike."*${w}*",from_name.ilike."*${w}*"`)
  const { data: msgs } = await mq.order('created_at', { ascending: false }).limit(100)
  const all = [...(docs ?? []).map((d: any) => ({ id: d.message_id, at: d.created_at })), ...(msgs ?? []).map((m: any) => ({ id: m.id, at: m.created_at }))]
  all.sort((a, b) => b.at.localeCompare(a.at))
  return [...new Set(all.map(a => a.id as string))].slice(0, 100)
}

export async function listMessages(db: Db, filter: 'open' | 'all', ids?: string[]): Promise<InboxMessageRow[]> {
  if (ids && !ids.length) return []
  let q = (db.from('inbox_messages') as any)
    .select(`id, from_email, from_name, subject, received_at, created_at, status, supplier:suppliers(name), documents:inbox_documents(${DOC_COLS})`)
    .order('created_at', { ascending: false })
    .limit(filter === 'open' ? 200 : 100)
  q = ids ? q.in('id', ids).neq('status', 'ignored') : filter === 'open' ? q.in('status', ['new', 'held']) : q.neq('status', 'ignored')
  const { data, error } = await q
  if (error) {
    // Without a foreign key PostgREST cannot embed the supplier: read it separately.
    return listMessagesPlain(db, filter, ids)
  }
  return (data ?? []).map((m: any) => ({
    id: m.id, from_email: m.from_email, from_name: m.from_name, subject: m.subject, received_at: m.received_at, created_at: m.created_at, status: m.status,
    supplier_name: (Array.isArray(m.supplier) ? m.supplier[0] : m.supplier)?.name ?? null,
    documents: (m.documents ?? []).sort((a: any, b: any) => a.created_at.localeCompare(b.created_at)).map(summary),
  }))
}

async function listMessagesPlain(db: Db, filter: 'open' | 'all', ids?: string[]): Promise<InboxMessageRow[]> {
  let q = (db.from('inbox_messages') as any)
    .select(`id, from_email, from_name, subject, received_at, created_at, status, supplier_id, documents:inbox_documents(${DOC_COLS})`)
    .order('created_at', { ascending: false })
    .limit(filter === 'open' ? 200 : 100)
  q = ids ? q.in('id', ids).neq('status', 'ignored') : filter === 'open' ? q.in('status', ['new', 'held']) : q.neq('status', 'ignored')
  const { data, error } = await q
  if (error) throw error
  const supIds = [...new Set((data ?? []).map((m: any) => m.supplier_id).filter(Boolean))]
  const { data: sup } = supIds.length ? await (db.from('suppliers') as any).select('id, name').in('id', supIds) : { data: [] }
  const names = new Map((sup ?? []).map((s: any) => [s.id, s.name]))
  return (data ?? []).map((m: any) => ({
    id: m.id, from_email: m.from_email, from_name: m.from_name, subject: m.subject, received_at: m.received_at, created_at: m.created_at, status: m.status,
    supplier_name: (names.get(m.supplier_id) as string | undefined) ?? null,
    documents: (m.documents ?? []).sort((a: any, b: any) => a.created_at.localeCompare(b.created_at)).map(summary),
  }))
}

/** Open messages, for the badge on the „Входящи“ tab. 0 before the migration. */
export async function openCount(db: Db): Promise<number> {
  const { count, error } = await (db.from('inbox_messages') as any).select('id', { count: 'exact', head: true }).in('status', ['new', 'held'])
  return error ? 0 : count ?? 0
}

export type OrderOption = { id: string; number: number; status: string; created_at: string; delivery_id: string | null }

export async function getMessage(db: Db, id: string) {
  const { data: message } = await (db.from('inbox_messages') as any).select('*').eq('id', id).maybeSingle()
  if (!message) return null
  const [{ data: docs }, { data: suppliers }, { data: known }] = await Promise.all([
    (db.from('inbox_documents') as any).select('*').eq('message_id', id).order('created_at'),
    (db.from('suppliers') as any).select('id, name, is_active').order('name'),
    message.from_email ? (db.from('inbox_senders') as any).select('email').eq('email', message.from_email) : Promise.resolve({ data: [] }),
  ])
  const supplierIds = [...new Set((docs ?? []).map((d: any) => d.supplier_id ?? d.result?.match?.supplier?.id).filter(Boolean))]
  const { data: orders } = supplierIds.length
    ? await (db.from('supplier_orders') as any).select('id, number, status, created_at, delivery_id, supplier_id')
      .in('supplier_id', supplierIds).in('status', ['sent', 'received'])
      .gte('created_at', new Date(Date.now() - 120 * 86_400_000).toISOString())
      .order('created_at', { ascending: false }).limit(60)
    : { data: [] }
  const { data: hints } = supplierIds.length
    ? await (db.from('inbox_supplier_hints') as any).select('supplier_id, hint').in('supplier_id', supplierIds)
    : { data: [] }
  const deliveryIds = (docs ?? []).map((d: any) => d.delivery_id).filter(Boolean)
  const { data: deliveries } = deliveryIds.length
    ? await (db.from('deliveries') as any).select('id, number, status').in('id', deliveryIds)
    : { data: [] }
  return {
    message,
    documents: (docs ?? []).map((d: any) => {
      const kind = fileKind(d.file_name, d.mime ?? '')
      return { ...d, file_kind: kind, readable: kind !== 'other' && !!d.storage_path }
    }),
    suppliers: suppliers ?? [],
    senderKnown: (known ?? []).length > 0,
    orders: (orders ?? []) as (OrderOption & { supplier_id: string })[],
    deliveries: (deliveries ?? []) as { id: string; number: number | null; status: string }[],
    hints: Object.fromEntries((hints ?? []).map((h: any) => [h.supplier_id, h.hint ?? ''])) as Record<string, string>,
  }
}
