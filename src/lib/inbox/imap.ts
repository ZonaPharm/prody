/**
 * Reading the mailbox over IMAP (SuperHosting: zonapharm.com, port 993, SSL).
 *
 * The mailbox may be a person's own (Владимир started with vladi@zonapharm.com),
 * so this is careful:
 *  - the folder is opened read-only (EXAMINE) and bodies are fetched with
 *    BODY.PEEK: nothing is marked as read, moved or deleted;
 *  - only the sender of each new message is looked at first; the body and the
 *    attachments are downloaded only for a known sender (Настройки → Входящ
 *    мейл), unless the mailbox is marked as only for documents.
 */
import { ImapFlow } from 'imapflow'
import { simpleParser, type ParsedMail, type Attachment } from 'mailparser'

export type ImapSettings = {
  imap_host: string
  imap_port: number
  imap_secure: boolean
  imap_user: string
  imap_pass: string
  folder: string
}

export type MailAttachment = { filename: string; contentType: string; content: Buffer; size: number; inline: boolean }

export type MailMessage = {
  uid: number
  messageKey: string
  fromEmail: string | null
  fromName: string | null
  subject: string | null
  date: Date | null
  text: string | null
  attachments: MailAttachment[]
}

export type PollResult = {
  uidValidity: number
  /** The last uid looked at: the next check starts after it. */
  lastUid: number
  messages: MailMessage[]
  /** Unknown senders: only the address, nothing else is kept. */
  skipped: string[]
  /** More new messages wait than one check takes. */
  more: boolean
  tooBig: { uid: number; fromEmail: string | null }[]
}

/** Messages per check; the next check (or „Провери сега“) takes the rest. */
export const MAX_MESSAGES = 15
/** A bigger message is not downloaded. */
export const MAX_MESSAGE_BYTES = 30 * 1024 * 1024
/** On the first check of a mailbox, how far back to look. */
export const FIRST_CHECK_DAYS = 3

function client(s: ImapSettings): ImapFlow {
  return new ImapFlow({
    host: s.imap_host,
    port: s.imap_port,
    secure: s.imap_secure,
    auth: { user: s.imap_user, pass: s.imap_pass },
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    // No "ID" with the app's name to the server.
    clientInfo: { name: 'mail' },
  } as any)
}

/** The text a person reads when the mailbox does not answer. */
export function imapErrorText(e: unknown): string {
  const err = e as any
  const raw = `${err?.responseText ?? ''} ${err?.message ?? ''} ${err?.code ?? ''}`.toLowerCase()
  if (err?.authenticationFailed || /authenticat|login|credentials|password/.test(raw)) return 'Грешен потребител или парола за пощата.'
  if (/enotfound|getaddrinfo/.test(raw)) return 'Сървърът на пощата не е намерен. Проверете адреса на сървъра.'
  if (/timeout|timed out|etimedout/.test(raw)) return 'Сървърът на пощата не отговаря (изтече времето).'
  if (/econnrefused/.test(raw)) return 'Сървърът отказа връзката. Проверете порта (993 със SSL).'
  if (/certificate|self.signed|tls|ssl/.test(raw)) return 'Проблем със защитената връзка (SSL). Проверете порта и SSL.'
  if (/mailbox|folder|nonexistent|doesn.t exist/.test(raw)) return 'Папката не е намерена в пощата.'
  return 'Пощата не може да се отвори: ' + String(err?.message ?? e).slice(0, 200)
}

function normEmail(v: string | null | undefined): string | null {
  const t = String(v ?? '').trim().toLowerCase()
  return t.includes('@') ? t : null
}

async function parse(uid: number, source: Buffer, envelopeFrom: string | null): Promise<MailMessage> {
  const m: ParsedMail = await simpleParser(source, { skipTextLinks: true })
  const from = (m.from as any)?.value?.[0]
  return {
    uid,
    messageKey: (m.messageId || `uid:${uid}:${m.date?.toISOString() ?? ''}`).slice(0, 500),
    // The server's envelope when the header could not be parsed.
    fromEmail: normEmail(from?.address) ?? envelopeFrom,
    fromName: from?.name ? String(from.name).slice(0, 200) : null,
    subject: m.subject ? m.subject.slice(0, 500) : null,
    date: m.date ?? null,
    text: (m.text || '').trim().slice(0, 5000) || null,
    attachments: (m.attachments || []).map((a: Attachment) => ({
      filename: (a.filename || 'файл').slice(0, 200),
      contentType: (a.contentType || 'application/octet-stream').toLowerCase(),
      content: a.content as Buffer,
      size: a.size ?? (a.content as Buffer).length,
      inline: a.contentDisposition === 'inline' || !!a.related,
    })),
  }
}

type Envelope = { uid: number; fromEmail: string | null; size: number }

async function envelopes(c: ImapFlow, uids: number[]): Promise<Envelope[]> {
  if (!uids.length) return []
  const out: Envelope[] = []
  for await (const msg of c.fetch(uids.join(','), { uid: true, envelope: true, size: true }, { uid: true })) {
    out.push({ uid: msg.uid, fromEmail: normEmail(msg.envelope?.from?.[0]?.address), size: Number(msg.size ?? 0) })
  }
  return out.sort((a, b) => a.uid - b.uid)
}

/**
 * New messages since the last check. `isKnown` says which senders to download;
 * `takeAll` (a mailbox only for documents) downloads every sender.
 */
export async function pollMailbox(
  s: ImapSettings,
  state: { uidValidity: number | null; lastUid: number },
  isKnown: (email: string | null) => boolean,
  takeAll: boolean,
): Promise<PollResult> {
  const c = client(s)
  await c.connect()
  try {
    const lock = await c.getMailboxLock(s.folder || 'INBOX', { readOnly: true })
    try {
      const mb = c.mailbox as any
      const uidValidity = Number(mb?.uidValidity ?? 0)
      let uids: number[]
      if (state.uidValidity == null || Number(state.uidValidity) !== uidValidity) {
        // A new mailbox (or one the server renumbered): only the last few days.
        const since = new Date(Date.now() - FIRST_CHECK_DAYS * 86_400_000)
        uids = ((await c.search({ since }, { uid: true })) || []) as number[]
      } else {
        // "N:*" always answers at least the newest message, even below N.
        uids = (((await c.search({ uid: `${state.lastUid + 1}:*` }, { uid: true })) || []) as number[]).filter(u => u > state.lastUid)
      }
      uids.sort((a, b) => a - b)
      const batch = uids.slice(0, MAX_MESSAGES)
      const result: PollResult = {
        uidValidity,
        lastUid: batch.length ? batch[batch.length - 1] : (state.uidValidity != null && Number(state.uidValidity) === uidValidity ? state.lastUid : Math.max(0, Number(mb?.uidNext ?? 1) - 1)),
        messages: [],
        skipped: [],
        more: uids.length > batch.length,
        tooBig: [],
      }
      for (const env of await envelopes(c, batch)) {
        if (!takeAll && !isKnown(env.fromEmail)) {
          if (env.fromEmail) result.skipped.push(env.fromEmail)
          continue
        }
        if (env.size > MAX_MESSAGE_BYTES) {
          result.tooBig.push({ uid: env.uid, fromEmail: env.fromEmail })
          continue
        }
        const one = await c.fetchOne(String(env.uid), { uid: true, source: true }, { uid: true })
        if (one && (one as any).source) result.messages.push(await parse(env.uid, (one as any).source as Buffer, env.fromEmail))
      }
      return result
    } finally {
      lock.release()
    }
  } finally {
    await c.logout().catch(() => c.close())
  }
}

/** Messages of one sender from the last `days` days (after adding a sender). */
export async function messagesFrom(s: ImapSettings, email: string, days: number, limit = 20): Promise<MailMessage[]> {
  const c = client(s)
  await c.connect()
  try {
    const lock = await c.getMailboxLock(s.folder || 'INBOX', { readOnly: true })
    try {
      const since = new Date(Date.now() - days * 86_400_000)
      const uids = (((await c.search({ from: email, since }, { uid: true })) || []) as number[]).sort((a, b) => b - a).slice(0, limit)
      const out: MailMessage[] = []
      for (const env of await envelopes(c, uids)) {
        // The server's FROM search matches parts of names too: keep only this address.
        if (env.fromEmail !== email.toLowerCase() || env.size > MAX_MESSAGE_BYTES) continue
        const one = await c.fetchOne(String(env.uid), { uid: true, source: true }, { uid: true })
        if (one && (one as any).source) out.push(await parse(env.uid, (one as any).source as Buffer, env.fromEmail))
      }
      return out
    } finally {
      lock.release()
    }
  } finally {
    await c.logout().catch(() => c.close())
  }
}

/** For „Провери връзката“: opens the folder and counts the messages. */
export async function testMailbox(s: ImapSettings): Promise<{ messages: number; folders: string[] }> {
  const c = client(s)
  await c.connect()
  try {
    const list = await c.list()
    const st = await c.status(s.folder || 'INBOX', { messages: true })
    return { messages: st ? Number(st.messages ?? 0) : 0, folders: list.map(f => f.path).slice(0, 50) }
  } finally {
    await c.logout().catch(() => c.close())
  }
}
