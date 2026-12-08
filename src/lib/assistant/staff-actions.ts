/**
 * What the assistant may PREPARE for a person who is not an admin (Владимир,
 * 2026-12-06: "Ще може ли да направи нещо за тях ако поискат?"). Only things
 * the person can already do on their own screens, only for themselves:
 *
 *   - a request to Офис for their own store (Заявки),
 *   - their own leave (Отпуски),
 *   - „Готово“ on a task given to them (Задачи).
 *
 * Like the admin drafts (actions.ts), nothing happens until the person presses
 * the button on the card. Who it is for and which store come from the session
 * (ctx.who) and, when the button is pressed, again from the users row; never
 * from the model. Each one goes to the activity log with the person's name and
 * "от AI асистента". The whole thing has its own switch in Настройки → AI
 * (ai_assistant_settings.staff_actions).
 */
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAction } from '@/lib/audit'
import { fetchByIds } from '@/lib/fetch-all'
import { hasRole } from '@/lib/roles'
import { requestProblem } from '@/lib/requests/office-stock'
import { completeManual, readManualFor } from '@/lib/ceo/manual-tasks-db'
import { isMissingDbObject } from '@/lib/ceo/gate'
import { KIND_LABEL, LEAVE_KINDS, type LeaveKind } from '@/lib/leave/leave'
import { sofiaDateTime } from '@/lib/date-utils'
import { noActContext, storeCard } from './actions'
import { fail, type AssistantTool, type ToolContext } from './tools'
import { clip } from './util'
import type { ActionCard } from './cards'
import type { Who } from './scope'

type Db = SupabaseClient<any, any, any>
type Actor = { id: string; name: string }
type Outcome =
  | { ok: true; result: { url?: string; label?: string; text: string } }
  | { ok: false; error: string }

export const STAFF_KINDS = ['stock_request', 'leave_request', 'task_done'] as const
export type StaffKind = (typeof STAFF_KINDS)[number]
export const isStaffKind = (k: string): k is StaffKind => (STAFF_KINDS as readonly string[]).includes(k)

const uuid = z.string().uuid()
const YMD = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата като 2026-12-24')
const MAX_REQUEST_LINES = 100

function who(ctx: ToolContext): Who | { error: string } {
  return ctx.who ?? { error: 'Не знам кой пита.' }
}
const noWho = (w: Who | { error: string }): w is { error: string } => 'error' in w

// ---------------------------------------------------------------------------
// What the card may come back with (the person can correct it before the button)
// ---------------------------------------------------------------------------

export const staffConfirmSchemas = {
  stock_request: z.object({
    notes: z.string().trim().max(500).nullable().optional(),
    lines: z.array(z.object({ product_id: uuid, quantity: z.number().int().min(1, 'Поне 1 брой').max(100_000) }))
      .min(1, 'Няма нито един продукт').max(MAX_REQUEST_LINES),
  }),
  leave_request: z.object({
    kind: z.enum(LEAVE_KINDS),
    start: YMD,
    end: YMD,
    note: z.string().trim().max(500).nullable().optional(),
  }).refine(v => v.end >= v.start, { message: 'Последният ден е преди първия' }),
  task_done: z.object({ note: z.string().trim().max(2000).nullable().optional() }),
} as const

/** The edited card stays within the proposal: a request keeps to the proposed products. */
export function staffWithinProposal(kind: StaffKind, proposal: any, edited: any): string | null {
  if (kind === 'stock_request') {
    const allowed = new Set((proposal.lines || []).map((l: any) => l.product_id))
    if (edited.lines.some((l: any) => !allowed.has(l.product_id))) return 'Продукт, който не беше в предложението.'
    if (new Set(edited.lines.map((l: any) => l.product_id)).size !== edited.lines.length) return 'Един продукт е два пъти.'
  }
  return null
}

// ---------------------------------------------------------------------------
// Pressing the button
// ---------------------------------------------------------------------------

async function profileOf(db: Db, id: string) {
  const { data } = await (db.from('users') as any).select('*').eq('id', id).maybeSingle()
  return data as any
}

export async function executeStaff(db: Db, actor: Actor, action: ActionCard, kind: StaffKind, edited: any): Promise<Outcome> {
  const meta = { via: 'ai_assistant', action_id: action.id }
  const profile = await profileOf(db, actor.id)
  if (!profile || profile.is_active === false) return { ok: false, error: 'Профилът не е активен.' }
  const admin = hasRole(profile, 'admin')

  if (kind === 'stock_request') {
    // The store is the person's store now, not whatever it was when the card was made.
    const storeId: string | null = profile.store_id ?? null
    if (!storeId) return { ok: false, error: 'Нямате обект в профила. Помолете администратор да Ви сложи обект.' }
    const items = edited.lines.map((l: any) => ({ product_id: l.product_id, quantity: l.quantity }))
    if (!admin) {
      let problem: string | null
      try { problem = await requestProblem(db, items) } catch { return { ok: false, error: 'Не успях да проверя наличността в Офис. Опитайте пак.' } }
      if (problem) return { ok: false, error: problem }
    }
    // One shared created_at: the screens group a request by it.
    const now = new Date().toISOString()
    const notes = edited.notes || null
    for (const item of items) {
      const { data, error } = await (db.from('stock_requests') as any).insert({
        product_id: item.product_id, store_id: storeId, requested_by: actor.id, requested_qty: item.quantity, notes, created_at: now,
      }).select('id').single()
      if (error) return { ok: false, error: 'Заявката не можа да се запише. Опитайте пак.' }
      await (db.from('request_events') as any).insert({
        request_id: data.id, status: 'pending', user_id: actor.id, notes: notes || 'Заявката е създадена (от AI асистента)', created_at: now,
      }).then(() => null, () => null)
    }
    await logAction({ action: 'request_create', userId: actor.id, userName: actor.name, entityType: 'stock_request', details: `${items.length} продукта (от AI асистента)`, metadata: meta })
    return { ok: true, result: { url: admin ? '/requests' : '/my-requests', label: 'Отвори заявките', text: 'Заявката е изпратена към Офис.' } }
  }

  if (kind === 'leave_request') {
    const { data, error } = await (db as any).rpc('request_leave', {
      p_user: actor.id, p_kind: edited.kind, p_start: edited.start, p_end: edited.end, p_note: edited.note ?? null, p_by: actor.id,
    })
    if (error) {
      if (isMissingDbObject(error)) return { ok: false, error: 'Отпуските още не са включени.' }
      // The leave rules answer in Bulgarian (past date, overlap, no substitute…).
      if (['42501', '22023', '23P01', 'P0001'].includes(error.code)) return { ok: false, error: error.message }
      console.error('assistant leave request failed:', JSON.stringify(error))
      return { ok: false, error: 'Молбата не можа да се запише. Опитайте пак.' }
    }
    await logAction({ action: 'leave_requested', userId: actor.id, userName: actor.name, entityType: 'leave', entityId: data ?? undefined, details: `${edited.kind}: ${edited.start} – ${edited.end} (от AI асистента)`, metadata: meta })
    return { ok: true, result: { url: admin ? '/leave' : '/my-leave', label: 'Отвори отпуските', text: 'Молбата е изпратена. CEO ще я одобри или откаже.' } }
  }

  // task_done: the task is the one on the card, and it must still be this person's.
  const taskId = action.payload?.task_id
  if (!uuid.safeParse(taskId).success) return { ok: false, error: 'Няма такава задача.' }
  let r: 'ok' | 'closed' | 'not_yours'
  try {
    r = await completeManual(db, taskId, actor.id, false, edited.note || null)
  } catch (e) {
    if (isMissingDbObject(e)) return { ok: false, error: 'Задачите от CEO още не са включени.' }
    throw e
  }
  if (r === 'closed') return { ok: false, error: 'Задачата вече е свършена или отменена.' }
  if (r === 'not_yours') return { ok: false, error: 'Задачата вече е на друг човек.' }
  await logAction({ action: 'task_done', userId: actor.id, userName: actor.name, entityType: 'manual_task', entityId: taskId, details: clip(`${action.payload?.task_title ?? ''} (от AI асистента)${edited.note ? `: ${edited.note}` : ''}`, 400) ?? undefined, metadata: meta })
  return { ok: true, result: { url: admin ? '/tasks' : '/my-tasks', label: 'Отвори задачите', text: 'Задачата е отбелязана като свършена.' } }
}

// ---------------------------------------------------------------------------
// Tools: read my tasks, prepare a card
// ---------------------------------------------------------------------------

const myTasks: AssistantTool = {
  name: 'my_tasks',
  description: 'Моите задачи от CEO, които още не са свършени: заглавие, бележка, срок. Само моите.',
  status: 'Гледам задачите Ви…',
  schema: z.object({}),
  async run(ctx) {
    const w = who(ctx); if (noWho(w)) return w
    try {
      const list = await readManualFor(ctx.db, w.userId)
      return {
        count: list.length,
        tasks: list.map(t => ({ id: t.id, title: t.title, note: t.note, due: t.due_at ? sofiaDateTime(t.due_at) : null, hours: t.estimate_hours == null ? null : Number(t.estimate_hours) })),
        note: 'Задачите по доставките (етикетиране, пратки, приемане) се отбелязват от екрана им, не оттук.',
      }
    } catch (e) {
      if (isMissingDbObject(e)) return { count: 0, tasks: [] }
      return fail(e)
    }
  },
}

const proposeStockRequest: AssistantTool = {
  name: 'propose_stock_request',
  description:
    'Подготвя заявка към Офис за МОЯ обект (карта с бутон; нищо не се праща преди човекът да натисне). ' +
    'Продуктите са по id от product_info. Може само това, което Офис има свободно сега.',
  status: 'Подготвям заявката…',
  schema: z.object({
    items: z.array(z.object({ product_id: uuid, quantity: z.number().int().min(1).max(100_000) })).min(1).max(MAX_REQUEST_LINES),
    notes: z.string().trim().max(500).optional(),
  }),
  async run(ctx, input) {
    const no = noActContext(ctx); if (no) return no
    const w = who(ctx); if (noWho(w)) return w
    if (!w.storeId) return { error: 'Нямате обект в профила, затова заявка не може. Кажи да питат администратор.' }
    const asked = input.items as { product_id: string; quantity: number }[]
    const ids = [...new Set(asked.map(i => i.product_id))]
    const products = await fetchByIds<any>(chunk => (ctx.db.from('products') as any).select('id, name, status').in('id', chunk), ids)
    const byId = new Map(products.map((p: any) => [p.id, p]))
    const missing = ids.filter(id => byId.get(id)?.status !== 'active')
    if (missing.length) return { error: 'Някой от продуктите го няма или не е активен. Потърси го пак с product_info.' }
    const items = ids.map(id => ({ product_id: id, quantity: asked.filter(i => i.product_id === id).reduce((a, i) => a + i.quantity, 0) }))
    let problem: string | null = null
    try { problem = await requestProblem(ctx.db, items) } catch { problem = null }
    if (problem) return { error: `Не може: ${problem}` }
    const store = (await ctx.names()).store(w.storeId)
    if (store && /^офис/i.test(store)) return { error: 'Обектът на този човек е Офис: Офис не пуска заявка към себе си.' }
    const card = await storeCard(ctx, 'stock_request', `Заявка към Офис: ${items.length} ${items.length === 1 ? 'продукт' : 'продукта'}`, {
      store_id: w.storeId, store_name: store, notes: input.notes ?? null,
      lines: items.map(i => ({ ...i, product_name: byId.get(i.product_id)?.name ?? '—' })),
    })
    return { ok: true, card_id: card.id, told: 'Под отговора има карта „Заявка към Офис“. Кажи с едно изречение да провери бройките и да натисне „Изпрати заявката“.' }
  },
}

const proposeLeave: AssistantTool = {
  name: 'propose_leave',
  description:
    'Подготвя МОЯ молба за отпуск (карта с бутон; нищо не се праща преди човекът да натисне). ' +
    'kind: paid (платен), unpaid (неплатен), sick (болничен). Датите са ГГГГ-ММ-ДД, включително.',
  status: 'Подготвям молбата…',
  schema: z.object({ kind: z.enum(LEAVE_KINDS), start: YMD, end: YMD, note: z.string().trim().max(500).optional() }),
  async run(ctx, input) {
    const no = noActContext(ctx); if (no) return no
    const w = who(ctx); if (noWho(w)) return w
    if (input.end < input.start) return { error: 'Последният ден е преди първия.' }
    const days = Math.round((Date.parse(input.end) - Date.parse(input.start)) / 86_400_000) + 1
    if (days > 366) return { error: 'Отпуската е по-дълга от година.' }
    const card = await storeCard(ctx, 'leave_request', `${KIND_LABEL[input.kind as LeaveKind]}: ${input.start} – ${input.end}`, {
      kind: input.kind, start: input.start, end: input.end, note: input.note ?? null, calendar_days: days,
    })
    return { ok: true, card_id: card.id, told: 'Под отговора има карта с молбата. Кажи с едно изречение да провери датите и да натисне „Изпрати молбата“; CEO я одобрява.' }
  },
}

const proposeTaskDone: AssistantTool = {
  name: 'propose_task_done',
  description: 'Подготвя „Готово“ за МОЯ задача от CEO (id от my_tasks), с бележка по желание. Карта с бутон.',
  status: 'Подготвям…',
  schema: z.object({ task_id: uuid, note: z.string().trim().max(2000).optional() }),
  async run(ctx, input) {
    const no = noActContext(ctx); if (no) return no
    const w = who(ctx); if (noWho(w)) return w
    let mine: Awaited<ReturnType<typeof readManualFor>>
    try { mine = await readManualFor(ctx.db, w.userId) } catch (e) { return isMissingDbObject(e) ? { error: 'Задачите от CEO още не са включени.' } : fail(e) }
    const task = mine.find(t => t.id === input.task_id)
    if (!task) return { error: 'Няма такава отворена задача на този човек. Виж my_tasks.' }
    const card = await storeCard(ctx, 'task_done', `Готово: ${clip(task.title, 150)}`, { task_id: task.id, task_title: task.title, note: input.note ?? null })
    return { ok: true, card_id: card.id, told: 'Под отговора има карта. Кажи с едно изречение да натисне „Отбележи като готово“.' }
  },
}

export const STAFF_ACTION_TOOLS = { myTasks, proposeStockRequest, proposeLeave, proposeTaskDone }
