import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/audit', () => ({ logAction: vi.fn(async () => {}) }))
const requestProblem = vi.fn(async (_db: unknown, _items: unknown): Promise<string | null> => null)
vi.mock('@/lib/requests/office-stock', () => ({ requestProblem: (db: unknown, items: unknown) => requestProblem(db, items) }))
const manual = vi.hoisted(() => ({
  readManualFor: vi.fn(async (_db: unknown, _user: string) => [] as any[]),
  completeManual: vi.fn(async (..._a: unknown[]) => 'ok' as 'ok' | 'closed' | 'not_yours'),
}))
vi.mock('@/lib/ceo/manual-tasks-db', () => manual)

import { STAFF_ACTION_TOOLS, executeStaff, staffConfirmSchemas, staffWithinProposal } from './staff-actions'
import { confirmSchemas, execute, isConfirmable } from './execute'
import { fakeDb, type Query } from './fake-db'
import type { ToolContext } from './tools'
import type { Who } from './scope'

const P1 = '11111111-1111-4111-8111-111111111111'
const P2 = '22222222-2222-4222-8222-222222222222'
const T1 = '44444444-4444-4444-8444-444444444444'
const STORE = '55555555-5555-4555-8555-555555555555'
const OTHER_STORE = '66666666-6666-4666-8666-666666666666'
const seller: Who = { userId: 'u-seller', name: 'Ани', roles: ['seller'], storeId: STORE }

function ctxFor(handler: (q: Query) => unknown[] | { error: unknown }, who: Who = seller) {
  const { db, queries } = fakeDb(handler)
  const cards: any[] = []
  const ctx: ToolContext = {
    db, who,
    names: async () => ({ store: (id: any) => (id === STORE ? 'Ботев' : id === OTHER_STORE ? 'Офис' : null), person: () => null }),
    act: { userId: who.userId, userName: who.name, conversationId: 'c1', questionSeq: 1, deliveries: false, emit: c => cards.push(c) },
  }
  return { ctx, queries, cards }
}
const insertsInto = (queries: Query[], table: string) => queries.filter(q => q.table === table && q.calls.some(c => c[0] === 'insert'))
const inserted = (q: Query) => q.calls.find(c => c[0] === 'insert')![1] as any

beforeEach(() => { requestProblem.mockReset(); requestProblem.mockResolvedValue(null); manual.readManualFor.mockReset(); manual.completeManual.mockReset() })

describe('propose_stock_request', () => {
  const handler = (q: Query) => {
    if (q.table === 'products') return [{ id: P1, name: 'Магнезий', status: 'active' }]
    if (q.table === 'ai_actions') return [{ id: 'a1', kind: 'stock_request', title: 't', status: 'proposed', payload: inserted(q).payload, result: null }]
    return []
  }
  it("is for the person's own store, from the session", async () => {
    const { ctx, queries } = ctxFor(handler)
    const out: any = await STAFF_ACTION_TOOLS.proposeStockRequest.run(ctx, { items: [{ product_id: P1, quantity: 2 }, { product_id: P1, quantity: 3 }] })
    expect(out.ok).toBe(true)
    const card = inserted(insertsInto(queries, 'ai_actions')[0])
    expect(card.user_id).toBe('u-seller')
    expect(card.payload.store_id).toBe(STORE)
    expect(card.payload.lines).toEqual([{ product_id: P1, quantity: 5, product_name: 'Магнезий' }])
    // Only a card: no request is written before the button.
    expect(insertsInto(queries, 'stock_requests')).toHaveLength(0)
  })
  it('says no when Офис has too few', async () => {
    requestProblem.mockResolvedValue('Магнезий: в Офис има само 1')
    const { ctx, queries } = ctxFor(handler)
    const out: any = await STAFF_ACTION_TOOLS.proposeStockRequest.run(ctx, { items: [{ product_id: P1, quantity: 9 }] })
    expect(out.error).toContain('само 1')
    expect(insertsInto(queries, 'ai_actions')).toHaveLength(0)
  })
  it('a person with no store, or Офис itself, cannot ask', async () => {
    const a: any = await STAFF_ACTION_TOOLS.proposeStockRequest.run(ctxFor(handler, { ...seller, storeId: null }).ctx, { items: [{ product_id: P1, quantity: 1 }] })
    expect(a.error).toContain('обект')
    const b: any = await STAFF_ACTION_TOOLS.proposeStockRequest.run(ctxFor(handler, { ...seller, storeId: OTHER_STORE }).ctx, { items: [{ product_id: P1, quantity: 1 }] })
    expect(b.error).toContain('Офис')
  })
  it('the tool has no field for another person or store', () => {
    const shape = Object.keys((STAFF_ACTION_TOOLS.proposeStockRequest.schema as any).shape)
    expect(shape.sort()).toEqual(['items', 'notes'])
    expect(Object.keys((STAFF_ACTION_TOOLS.proposeLeave.schema as any).shape)).not.toContain('user_id')
  })
})

describe('confirming a staff card', () => {
  const action = (kind: string, payload: any) => ({ id: 'a1', kind, title: 't', status: 'proposed', payload, result: null }) as any

  it('the request goes to the store in the users row now, by this person', async () => {
    const { db, queries } = fakeDb(q => {
      if (q.table === 'users') return [{ id: 'u-seller', store_id: STORE, roles: ['seller'], role: 'seller', is_active: true }]
      if (q.table === 'stock_requests') return [{ id: 'r1' }]
      return []
    })
    const edited = staffConfirmSchemas.stock_request.parse({ lines: [{ product_id: P1, quantity: 4 }] })
    const out = await executeStaff(db, { id: 'u-seller', name: 'Ани' }, action('stock_request', { store_id: OTHER_STORE, lines: [{ product_id: P1 }] }), 'stock_request', edited)
    expect(out.ok).toBe(true)
    const row = inserted(insertsInto(queries, 'stock_requests')[0])
    expect(row).toMatchObject({ product_id: P1, store_id: STORE, requested_by: 'u-seller', requested_qty: 4 })
    expect(requestProblem).toHaveBeenCalled()
  })
  it('a deactivated person cannot confirm', async () => {
    const { db } = fakeDb(q => (q.table === 'users' ? [{ id: 'u', is_active: false, roles: ['seller'] }] : []))
    const out = await executeStaff(db, { id: 'u', name: 'X' }, action('leave_request', {}), 'leave_request', { kind: 'paid', start: '2026-12-20', end: '2026-12-21' })
    expect(out).toMatchObject({ ok: false })
  })
  it('leave is always for the person pressing the button', async () => {
    const { db, queries } = fakeDb(q => {
      if (q.table === 'users') return [{ id: 'u-seller', roles: ['seller'], is_active: true }]
      if (q.table === 'rpc:request_leave') return ['leave-1']
      return []
    })
    const out = await executeStaff(db, { id: 'u-seller', name: 'Ани' }, action('leave_request', {}), 'leave_request', { kind: 'paid', start: '2026-12-20', end: '2026-12-22', note: null })
    expect(out.ok).toBe(true)
    const args = queries.find(q => q.table === 'rpc:request_leave')!.calls[0][1] as any
    expect(args).toMatchObject({ p_user: 'u-seller', p_by: 'u-seller', p_kind: 'paid' })
  })
  it("the leave rules' own message comes back", async () => {
    const { db } = fakeDb(q => {
      if (q.table === 'users') return [{ id: 'u', roles: ['seller'], is_active: true }]
      if (q.table === 'rpc:request_leave') return { error: { code: '22023', message: 'Отпуската не може да започва в миналото' } }
      return []
    })
    const out: any = await executeStaff(db, { id: 'u', name: 'X' }, action('leave_request', {}), 'leave_request', { kind: 'paid', start: '2020-01-01', end: '2020-01-02' })
    expect(out.error).toContain('миналото')
  })
  it('a task is done only by the person it is given to (never "for others")', async () => {
    manual.completeManual.mockResolvedValue('not_yours')
    const { db } = fakeDb(q => (q.table === 'users' ? [{ id: 'u', roles: ['seller'], is_active: true }] : []))
    const out: any = await executeStaff(db, { id: 'u', name: 'X' }, action('task_done', { task_id: T1 }), 'task_done', { note: null })
    expect(manual.completeManual).toHaveBeenCalledWith(db, T1, 'u', false, null)
    expect(out.error).toContain('друг')
  })
  it('execute() hands the staff kinds over, and they are confirmable', async () => {
    expect(isConfirmable('stock_request') && isConfirmable('leave_request') && isConfirmable('task_done')).toBe(true)
    manual.completeManual.mockResolvedValue('ok')
    const { db } = fakeDb(q => (q.table === 'users' ? [{ id: 'u', roles: ['driver'], is_active: true }] : []))
    const out: any = await execute(db, { id: 'u', name: 'X' }, action('task_done', { task_id: T1, task_title: 'Измий колата' }), 'task_done', confirmSchemas.task_done.parse({}))
    expect(out.ok).toBe(true)
    expect(out.result.url).toBe('/my-tasks')
  })
  it('the edited request keeps to the proposed products', () => {
    const proposal = { lines: [{ product_id: P1 }] }
    expect(staffWithinProposal('stock_request', proposal, { lines: [{ product_id: P1, quantity: 1 }] })).toBeNull()
    expect(staffWithinProposal('stock_request', proposal, { lines: [{ product_id: P2, quantity: 1 }] })).toContain('не беше')
    expect(staffWithinProposal('stock_request', proposal, { lines: [{ product_id: P1, quantity: 1 }, { product_id: P1, quantity: 2 }] })).toContain('два пъти')
  })
})

describe('propose_task_done', () => {
  it("only one of the person's own open tasks", async () => {
    manual.readManualFor.mockResolvedValue([{ id: T1, title: 'Подреди витрината' }])
    const { ctx, queries } = ctxFor(q => (q.table === 'ai_actions' ? [{ id: 'a1', ...inserted(q) }] : []))
    const other: any = await STAFF_ACTION_TOOLS.proposeTaskDone.run(ctx, { task_id: P1 })
    expect(other.error).toBeTruthy()
    expect(manual.readManualFor).toHaveBeenCalledWith(ctx.db, 'u-seller')
    const mine: any = await STAFF_ACTION_TOOLS.proposeTaskDone.run(ctx, { task_id: T1 })
    expect(mine.ok).toBe(true)
    expect(inserted(insertsInto(queries, 'ai_actions')[0]).payload.task_id).toBe(T1)
  })
})

describe('without the switch there are no cards', () => {
  it('every propose tool refuses when there is no act context', async () => {
    const { ctx } = ctxFor(() => [])
    delete (ctx as any).act
    for (const t of [STAFF_ACTION_TOOLS.proposeLeave, STAFF_ACTION_TOOLS.proposeStockRequest, STAFF_ACTION_TOOLS.proposeTaskDone]) {
      const out: any = await t.run(ctx, { kind: 'paid', start: '2026-12-20', end: '2026-12-20', items: [{ product_id: P1, quantity: 1 }], task_id: T1 })
      expect(out.error).toBeTruthy()
    }
  })
})
