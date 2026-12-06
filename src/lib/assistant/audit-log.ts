/**
 * Настройки → AI → „Разговори“: what everyone asked the assistant, what it
 * looked up and what it answered (Владимир, 2026-12-06: traceability). Admins
 * only. Read from ai_messages, which keeps every step: the question, each tool
 * call with its input, each tool result, and the answer.
 */
import { fetchAll } from '@/lib/fetch-all'
import { clip } from './util'

type Db = any

export type AuditItem =
  | { type: 'question'; text: string; at: string }
  | { type: 'tool'; name: string; input: string; refused: boolean }
  | { type: 'result'; text: string }
  | { type: 'answer'; text: string; at: string }

const REFUSED_TOOL = /Няма инструмент/

/** One conversation, step by step. Pure (tested). */
export function auditItems(rows: { role: string; content: unknown; display: string | null; created_at: string }[]): AuditItem[] {
  const out: AuditItem[] = []
  const calls = new Map<string, Extract<AuditItem, { type: 'tool' }>>()
  for (const r of rows) {
    if (r.role === 'user' && r.display != null) { out.push({ type: 'question', text: r.display, at: r.created_at }); continue }
    if (r.role === 'assistant' && r.display != null) { out.push({ type: 'answer', text: r.display, at: r.created_at }); continue }
    const msgs = Array.isArray(r.content) ? (r.content as any[]) : []
    for (const m of msgs) {
      if (m?.role === 'assistant') {
        for (const c of m.tool_calls || []) {
          const item = { type: 'tool' as const, name: String(c.function?.name ?? '?'), input: clip(String(c.function?.arguments ?? ''), 300) ?? '', refused: false }
          if (c.id) calls.set(String(c.id), item)
          out.push(item)
        }
      } else if (m?.role === 'tool') {
        const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
        // "No such tool": this person's role does not have it, so it was refused.
        if (REFUSED_TOOL.test(text)) { const call = calls.get(String(m.tool_call_id)); if (call) call.refused = true }
        out.push({ type: 'result', text: clip(text, 400) ?? '' })
      }
    }
  }
  return out
}

export type AuditConversation = {
  id: string; title: string; user: string; updated_at: string; questions: number; out_of_scope: number
}

/** The conversations of the last `days` days, newest first, with who and how many questions. */
export async function listAllConversations(db: Db, days = 30, userId?: string): Promise<AuditConversation[]> {
  const since = new Date(Date.now() - days * 86_400_000).toISOString()
  let q = (db.from('ai_conversations') as any).select('id, title, updated_at, user_id').gte('updated_at', since)
  if (userId) q = q.eq('user_id', userId)
  const [convs, users, counts, flags] = await Promise.all([
    q.order('updated_at', { ascending: false }).limit(300).then((r: any) => r.data ?? []),
    fetchAll<any>(() => (db.from('users') as any).select('id, display_name, email').order('id')),
    fetchAll<any>(() => (db.from('ai_messages') as any).select('conversation_id').eq('role', 'user').not('display', 'is', null)
      .gte('created_at', since).order('id')).catch(() => [] as any[]),
    fetchAll<any>(() => (db.from('audit_logs') as any).select('user_id, created_at').eq('action', 'ai_out_of_scope')
      .gte('created_at', since).order('id')).catch(() => [] as any[]),
  ])
  const name = new Map(users.map((u: any) => [u.id, u.display_name || u.email || '—']))
  const perConv = new Map<string, number>()
  for (const m of counts) perConv.set(m.conversation_id, (perConv.get(m.conversation_id) ?? 0) + 1)
  const perUser = new Map<string, number>()
  for (const f of flags) perUser.set(f.user_id, (perUser.get(f.user_id) ?? 0) + 1)
  return convs.map((c: any) => ({
    id: c.id, title: c.title, user: name.get(c.user_id) ?? '—', updated_at: c.updated_at,
    questions: perConv.get(c.id) ?? 0, out_of_scope: perUser.get(c.user_id) ?? 0,
  }))
}

export async function loadAudit(db: Db, conversationId: string) {
  const { data: conv } = await (db.from('ai_conversations') as any).select('id, title, user_id').eq('id', conversationId).maybeSingle()
  if (!conv) return null
  const [rows, user] = await Promise.all([
    fetchAll<any>(() => (db.from('ai_messages') as any).select('seq, role, content, display, created_at').eq('conversation_id', conversationId).order('seq')),
    (db.from('users') as any).select('display_name, email').eq('id', conv.user_id).maybeSingle().then((r: any) => r.data),
  ])
  return { id: conv.id, title: conv.title, user: user?.display_name || user?.email || '—', items: auditItems(rows) }
}
