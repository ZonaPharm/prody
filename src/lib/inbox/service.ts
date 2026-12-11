/**
 * The inbox at work: check the mailbox, keep the new messages and their files,
 * and read the documents one by one. Used by the 15-minute check
 * (/api/cron/inbox, from GitHub Actions) and by „Провери сега“.
 *
 * Every write here is with the service key; the routes check the person first.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { fileKind, readDocument, storedKind, unreadableText, type SupplierHints } from './read'
import { matchDocument } from './match'
import { documentChecks } from './checks'
import { chosenDirection, documentDirection, ownCompanies, type Direction } from './direction'
import { imapErrorText, messagesFrom, pollMailbox, type MailMessage } from './imap'
import { inboxReady, mergeSkipped, type InboxSettingsRow } from './settings'
import type { ReadDoc, StoredResult } from './types'

type Db = SupabaseClient<any, any, any>

export const BUCKET = 'inbox-files'
/** A document that stayed "reading" this long (the function stopped) is read again. */
const STALE_READING_MS = 10 * 60_000
const MAX_ATTEMPTS = 3
const MAX_FILE_BYTES = 20 * 1024 * 1024

export async function loadSettings(db: Db): Promise<InboxSettingsRow | null> {
  const { data } = await (db.from('inbox_settings') as any).select('*').eq('id', 1).maybeSingle()
  return data ?? null
}

async function knownSenders(db: Db): Promise<Map<string, string | null>> {
  const { data } = await (db.from('inbox_senders') as any).select('email, supplier_id')
  return new Map((data ?? []).map((r: any) => [r.email, r.supplier_id]))
}

/** Files that are no document: signatures, calendar invites, small pictures in the text (logos). */
export function skipAttachment(a: { filename: string; contentType: string; size: number; inline: boolean }): boolean {
  if (/\.(p7s|p7m|asc|sig|ics|vcf|eml|msg|mobileconfig)$/i.test(a.filename)) return true
  if (/pkcs7|pgp-signature|calendar|vcard/i.test(a.contentType)) return true
  if (a.contentType.startsWith('image/') && (a.inline || a.size < 30_000)) return true
  return false
}

function safeName(name: string): string {
  const ext = (name.match(/\.[a-z0-9]{1,6}$/i)?.[0] ?? '').toLowerCase()
  return (name.replace(/\.[a-z0-9]{1,6}$/i, '').normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'file') + ext
}

async function upload(db: Db, path: string, body: Buffer, contentType: string) {
  const put = () => db.storage.from(BUCKET).upload(path, body, { contentType, upsert: true })
  let { error } = await put()
  if (error && /not found|bucket/i.test(error.message)) {
    // The migration makes the bucket; this covers a database where it was not made.
    await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_FILE_BYTES })
    ;({ error } = await put())
  }
  if (error) throw new Error('Файлът не можа да се запази: ' + error.message)
}

/** Keeps one message and its files. Returns false when it was already there. */
export async function ingestMessage(db: Db, msg: MailMessage, supplierId: string | null): Promise<boolean> {
  const { data: rows, error } = await (db.from('inbox_messages') as any)
    .upsert({
      message_key: msg.messageKey,
      imap_uid: msg.uid,
      from_email: msg.fromEmail,
      from_name: msg.fromName,
      subject: msg.subject,
      body_text: msg.text,
      received_at: msg.date?.toISOString() ?? null,
      supplier_id: supplierId,
    }, { onConflict: 'message_key', ignoreDuplicates: true })
    .select('id')
  if (error) throw new Error('Писмото не можа да се запише: ' + error.message)
  const id = rows?.[0]?.id as string | undefined
  if (!id) return false

  const files = msg.attachments.filter(a => !skipAttachment(a))
  let readable = 0
  for (let i = 0; i < files.length; i++) {
    const a = files[i]
    const kind = fileKind(a.filename, a.contentType)
    const tooBig = a.size > MAX_FILE_BYTES
    const path = `${id}/${i + 1}-${safeName(a.filename)}`
    if (!tooBig) await upload(db, path, a.content, a.contentType)
    const read = kind !== 'other' && !tooBig
    if (read) readable++
    await (db.from('inbox_documents') as any).insert({
      message_id: id,
      file_name: a.filename,
      mime: a.contentType,
      size_bytes: a.size,
      storage_path: tooBig ? null : path,
      file_kind: storedKind(kind),
      status: read ? 'waiting' : 'skipped',
      error: tooBig ? 'Файлът е над 20 MB и не е взет.' : kind === 'other' ? unreadableText(a.filename) : null,
      supplier_id: supplierId,
    })
  }
  // A message with nothing to read (a note from the supplier) needs nothing done.
  if (!readable) await (db.from('inbox_messages') as any).update({ status: 'done' }).eq('id', id)
  return true
}

export type CheckOutcome =
  | { ok: true; fetched: number; skipped: number; more: boolean }
  | { ok: false; error: string; disabled?: boolean }

/** One check of the mailbox. Reading the documents is separate (processQueue). */
export async function checkMailbox(db: Db, opts: { force?: boolean } = {}): Promise<CheckOutcome> {
  const s = await loadSettings(db)
  if (!s?.enabled && !opts.force) return { ok: false, error: 'Входящият мейл е изключен в Настройки.', disabled: true }
  if (!inboxReady(s)) return { ok: false, error: 'Няма въведени сървър, потребител и парола на пощата (Настройки → Входящ мейл).', disabled: true }

  const known = await knownSenders(db)
  const now = new Date().toISOString()
  try {
    const res = await pollMailbox(
      { imap_host: s.imap_host, imap_port: s.imap_port, imap_secure: s.imap_secure, imap_user: s.imap_user, imap_pass: s.imap_pass, folder: s.folder },
      { uidValidity: s.uid_validity, lastUid: Number(s.last_uid ?? 0) },
      email => !!email && known.has(email),
      !s.only_known,
    )
    let fetched = 0
    for (const m of res.messages) {
      if (await ingestMessage(db, m, (m.fromEmail && known.get(m.fromEmail)) || null)) fetched++
    }
    const tooBig = res.tooBig.map(t => t.fromEmail).filter(Boolean)
    const update: Record<string, unknown> = {
      last_check_at: now,
      last_check_ok: true,
      last_check_error: tooBig.length ? `Писмо от ${tooBig.join(', ')} е над 30 MB и не е взето.` : null,
      skipped_senders: mergeSkipped(s.skipped_senders, res.skipped, new Set(known.keys()), now),
      uid_validity: res.uidValidity,
      last_uid: res.lastUid,
    }
    // Two checks at once: the later must not move the mark back.
    let q = (db.from('inbox_settings') as any).update(update).eq('id', 1)
    if (s.uid_validity != null && Number(s.uid_validity) === res.uidValidity) q = q.lte('last_uid', res.lastUid)
    const { data: moved } = await q.select('id')
    if (!moved?.length) await (db.from('inbox_settings') as any).update({ last_check_at: now, last_check_ok: true }).eq('id', 1)
    return { ok: true, fetched, skipped: res.skipped.length, more: res.more }
  } catch (e) {
    const text = imapErrorText(e)
    // Said once when it starts failing, not every 15 minutes (each console.error is an app error).
    if (s.last_check_ok !== false) console.error('inbox: mailbox check failed:', text)
    await (db.from('inbox_settings') as any).update({ last_check_at: now, last_check_ok: false, last_check_error: text }).eq('id', 1)
    return { ok: false, error: text }
  }
}

/** After a sender is added: their messages of the last `days` days. */
export async function fetchFromSender(db: Db, email: string, supplierId: string | null, days = 14): Promise<number> {
  const s = await loadSettings(db)
  if (!inboxReady(s)) return 0
  const list = await messagesFrom(
    { imap_host: s.imap_host, imap_port: s.imap_port, imap_secure: s.imap_secure, imap_user: s.imap_user, imap_pass: s.imap_pass, folder: s.folder },
    email, days,
  )
  let n = 0
  for (const m of list) if (await ingestMessage(db, m, supplierId)) n++
  return n
}

/** Claims the next document to read; two checks at once never read the same one. */
async function claimNext(db: Db): Promise<any | null> {
  const stale = new Date(Date.now() - STALE_READING_MS).toISOString()
  const { data: candidates } = await (db.from('inbox_documents') as any)
    .select('id, status, attempts, reading_since')
    .or(`status.eq.waiting,and(status.eq.reading,reading_since.lt."${stale}")`)
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at')
    .limit(5)
  for (const c of candidates ?? []) {
    const { data } = await (db.from('inbox_documents') as any)
      .update({ status: 'reading', reading_since: new Date().toISOString(), attempts: (c.attempts ?? 0) + 1 })
      .eq('id', c.id).eq('status', c.status).eq('attempts', c.attempts ?? 0)
      .select('*, message:inbox_messages(from_email, supplier_id)')
    if (data?.length) return data[0]
  }
  return null
}

/** Matches and checks a read document (also after a person picks the supplier or the order). */
export async function evaluate(db: Db, doc: ReadDoc, ctx: {
  documentId: string; senderEmail: string | null; supplierId?: string | null; orderId?: string | null; direction?: Direction | null
  /** Carried over from the stored result: the source text and a kind a person set. */
  keep?: Pick<StoredResult, 'source' | 'kind_by'> | null
}): Promise<StoredResult> {
  const settings = await loadSettings(db)
  const own = ownCompanies(settings?.own_companies)
  const direction = ctx.direction ? chosenDirection(ctx.direction, doc, own) : documentDirection(doc, own)
  // Not a delivery: no supplier or order to look for (the „supplier“ on it is us).
  const notDelivery = direction.value === 'out' || direction.value === 'internal'
  const match = await matchDocument(db, doc, {
    senderEmail: notDelivery ? null : ctx.senderEmail,
    documentId: ctx.documentId,
    supplierId: notDelivery ? null : ctx.supplierId,
    orderId: notDelivery ? null : ctx.orderId,
    notDelivery,
  })
  const out: StoredResult = { doc, match, checks: documentChecks(doc, match, direction), direction }
  if (ctx.keep?.source) out.source = ctx.keep.source
  if (ctx.keep?.kind_by) out.kind_by = ctx.keep.kind_by
  return out
}

/**
 * Our companies changed (Настройки): the open documents get their direction and
 * checks again. A direction a person chose stays. Up to 200, newest first.
 */
export async function reevaluateOpen(db: Db): Promise<number> {
  const { data } = await (db.from('inbox_documents') as any)
    .select('id, result, supplier_id, supplier_order_id, message:inbox_messages(from_email)')
    .eq('status', 'read').not('result', 'is', null)
    .order('created_at', { ascending: false }).limit(200)
  let n = 0
  for (const row of data ?? []) {
    const message = Array.isArray(row.message) ? row.message[0] : row.message
    const person = row.result.direction?.by === 'person' ? row.result.direction.value : null
    const result = await evaluate(db, row.result.doc, {
      documentId: row.id, senderEmail: message?.from_email ?? null,
      supplierId: row.result.match?.supplier?.id ?? null, orderId: row.result.match?.order?.id ?? null, direction: person, keep: row.result,
    })
    await (db.from('inbox_documents') as any).update({
      result, supplier_id: result.match.supplier?.id ?? null, supplier_order_id: result.match.order?.id ?? null,
    }).eq('id', row.id).eq('status', 'read')
    n++
  }
  return n
}

function docDate(v: string | null): string | null {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null
}

/** What was learnt about this supplier's documents (none before the first checked one). */
export async function supplierHints(db: Db, supplierId: string | null): Promise<SupplierHints | null> {
  if (!supplierId) return null
  const [{ data: h }, { data: s }] = await Promise.all([
    (db.from('inbox_supplier_hints') as any).select('hint, example').eq('supplier_id', supplierId).maybeSingle(),
    (db.from('suppliers') as any).select('name').eq('id', supplierId).maybeSingle(),
  ])
  if (!s || !h) return null
  return { supplierName: s.name, hint: h.hint ?? null, example: h.example ?? null }
}

/** Reads one claimed document and stores what came out. */
export async function readClaimed(db: Db, row: any, opts: { asImage?: boolean } = {}): Promise<void> {
  const message = Array.isArray(row.message) ? row.message[0] : row.message
  const fail = (error: string, cost = 0) => (db.from('inbox_documents') as any)
    .update({ status: 'failed', error, reading_since: null, cost_usd: Number(row.cost_usd ?? 0) + cost }).eq('id', row.id)
  if (!row.storage_path) { await fail('Файлът не е запазен.'); return }
  const { data: blob, error } = await db.storage.from(BUCKET).download(row.storage_path)
  if (error || !blob) { await fail('Файлът не можа да се отвори от хранилището.'); return }
  const bytes = new Uint8Array(await blob.arrayBuffer())

  const out = await readDocument(row.file_name, row.mime ?? '', bytes, { ...opts, hints: await supplierHints(db, row.supplier_id ?? message?.supplier_id ?? null) })
  if (!out.ok) { await fail(out.error, out.costUsd); return }

  // A direction a person chose is kept when the document is read again.
  const person = row.result?.direction?.by === 'person' ? row.result.direction.value : null
  // So is a kind a person chose.
  if (row.result?.kind_by === 'person' && row.result.doc?.kind) out.doc.kind = row.result.doc.kind
  const result = await evaluate(db, out.doc, {
    documentId: row.id, senderEmail: message?.from_email ?? null, supplierId: row.supplier_id ?? message?.supplier_id ?? null, direction: person,
    keep: { source: out.text ? { text: out.text } : undefined, kind_by: row.result?.kind_by },
  })
  await (db.from('inbox_documents') as any).update({
    status: 'read',
    read_by: out.by,
    result,
    error: null,
    reading_since: null,
    read_at: new Date().toISOString(),
    cost_usd: Number(row.cost_usd ?? 0) + out.costUsd,
    doc_kind: out.doc.kind,
    doc_number: out.doc.number,
    doc_date: docDate(out.doc.date),
    supplier_id: result.match.supplier?.id ?? null,
    supplier_order_id: result.match.order?.id ?? null,
  }).eq('id', row.id)
}

/** Reads waiting documents until the time is up. Returns how many were read. */
export async function processQueue(db: Db, budgetMs: number): Promise<number> {
  const until = Date.now() + budgetMs
  let n = 0
  while (Date.now() < until) {
    const row = await claimNext(db)
    if (!row) break
    try {
      await readClaimed(db, row)
    } catch (e) {
      console.error('inbox: reading a document failed:', e instanceof Error ? e.message : String(e))
      await (db.from('inbox_documents') as any).update({ status: 'failed', error: 'Четенето спря с грешка. Опитайте „Прочети отново“.', reading_since: null }).eq('id', row.id)
    }
    n++
  }
  return n
}

/** "Прочети отново" from the screen: this one document, now. */
export async function rereadDocument(db: Db, id: string, opts: { asImage?: boolean } = {}): Promise<{ ok: boolean; error?: string }> {
  const { data: row } = await (db.from('inbox_documents') as any).select('file_name, mime').eq('id', id).maybeSingle()
  if (!row) return { ok: false, error: 'Документът не е намерен.' }
  if (fileKind(row.file_name, row.mime ?? '') === 'other') return { ok: false, error: unreadableText(row.file_name) }
  const { data } = await (db.from('inbox_documents') as any)
    .update({ status: 'reading', reading_since: new Date().toISOString() })
    .eq('id', id).in('status', ['waiting', 'held', 'read', 'failed', 'skipped'])
    .not('storage_path', 'is', null)
    .select('*, message:inbox_messages(from_email, supplier_id)')
  if (!data?.length) return { ok: false, error: 'Документът се чете в момента или вече е обработен.' }
  // A file skipped before Prody could read its kind (Word): its message is open again.
  await (db.from('inbox_messages') as any).update({ status: 'new' }).eq('id', data[0].message_id).eq('status', 'done')
  await readClaimed(db, data[0], opts)
  return { ok: true }
}

