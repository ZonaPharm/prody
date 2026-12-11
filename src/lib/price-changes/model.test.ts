import { describe, expect, it } from 'vitest'
import {
  ACK_DAYS, adminTasks, afterProposal, ceoTasks, direction, mayOnRow, needsAck, needsCeo, needsLabels,
  officeTasks, oldSummary, rowStep, storeLine, storeTasks, toItems,
  type AckRow, type ChangeRow, type Names, type StoreRow,
} from './model'

const NOW = Date.parse('2026-12-11T12:00:00Z')
const DAY = 86_400_000

function change(p: Partial<ChangeRow> = {}): ChangeRow {
  return {
    id: 'c1', product_id: 'p1', old_price: 10, new_price: 12, label_kind: 'full', mode: 'labels', status: 'applied',
    changed_by: 'u-admin', changed_at: new Date(NOW - DAY).toISOString(), approved_by: 'u-ceo', approved_at: new Date(NOW - DAY).toISOString(),
    closed_at: null, closed_reason: null, ...p,
  }
}

function row(p: Partial<StoreRow> = {}): StoreRow {
  return {
    id: 'r1', change_id: 'c1', store_id: 's-botev', units: 4, warehouse: false,
    printed_at: null, printed_by: null, sent_at: null, sent_by: null, sent_how: null, sent_shipment_id: null,
    done_at: null, done_by: null, ...p,
  }
}

const names: Names = {
  products: new Map([['p1', 'Магнезий'], ['p2', 'Цинк']]),
  stores: new Map([['s-botev', 'Ботев'], ['s-varna', 'Варна'], ['s-office', 'Офис']]),
  users: new Map([['u-admin', 'Наталия'], ['u-seller', 'Иван'], ['u-ceo', 'Мира']]),
}

describe('who approves', () => {
  it('the CEO approves every change, except her own', () => {
    expect(needsCeo('labels', false)).toBe(true)
    expect(needsCeo('sellout', false)).toBe(true)
    expect(needsCeo('now', false)).toBe(true)
    expect(needsCeo('now', true)).toBe(false)
  })
})

describe('the label path of one location', () => {
  it('new labels: print, send, swap, done; Офис swaps its own right after printing', () => {
    const c = change()
    expect(rowStep(c, row())).toBe('print')
    expect(rowStep(c, row({ printed_at: 'x' }))).toBe('send')
    expect(rowStep(c, row({ printed_at: 'x', sent_at: 'y' }))).toBe('swap')
    expect(rowStep(c, row({ printed_at: 'x', sent_at: 'y', done_at: 'z' }))).toBe('done')
    expect(rowStep(c, row({ warehouse: true, printed_at: 'x' }))).toBe('swap')
  })
  it('until sold out: only Офис gets new labels, the stores sell the old ones', () => {
    const c = change({ mode: 'sellout' })
    expect(needsLabels(c, { warehouse: false })).toBe(false)
    expect(needsLabels(c, { warehouse: true })).toBe(true)
    expect(rowStep(c, row())).toBe('none')
  })
  it('no labels at once, for products without a sticker, while waiting, or after closing', () => {
    expect(rowStep(change({ mode: 'now' }), row())).toBe('none')
    expect(rowStep(change({ label_kind: 'none' }), row())).toBe('none')
    expect(rowStep(change({ status: 'waiting' }), row())).toBe('none')
    expect(rowStep(change({ closed_at: 'x' }), row())).toBe('none')
    expect(rowStep(change({ mode: null }), row())).toBe('none')
  })
})

describe('„Разбрах“', () => {
  const acks: AckRow[] = [{ store_row_id: 'r1', user_id: 'u-other', acked_at: 'x' }]
  it('every seller presses it themselves', () => {
    expect(needsAck(change(), row(), acks, 'u-seller', NOW)).toBe(true)
    expect(needsAck(change(), row(), [...acks, { store_row_id: 'r1', user_id: 'u-seller', acked_at: 'x' }], 'u-seller', NOW)).toBe(false)
  })
  it('not for Офис, a change waiting for the CEO, a closed or an old change, or people who came later', () => {
    expect(needsAck(change(), row({ warehouse: true }), [], 'u-seller', NOW)).toBe(false)
    expect(needsAck(change({ status: 'waiting' }), row(), [], 'u-seller', NOW)).toBe(false)
    expect(needsAck(change({ closed_at: 'x' }), row(), [], 'u-seller', NOW)).toBe(false)
    expect(needsAck(change({ changed_at: new Date(NOW - (ACK_DAYS + 1) * DAY).toISOString() }), row(), [], 'u-seller', NOW)).toBe(false)
    expect(needsAck(change(), row(), [], 'u-seller', NOW, new Date(NOW).toISOString())).toBe(false)
  })
})

describe('items and cards', () => {
  const rows = [
    row(),
    row({ id: 'r2', store_id: 's-varna', units: 2, printed_at: 'x' }),
    row({ id: 'r3', store_id: 's-office', units: 10, warehouse: true }),
  ]
  const items = toItems([change()], rows, [], names, { id: 'u-seller' }, NOW, new Map([['r1', 3]]))

  it('names, steps and the units left with the old price', () => {
    const botev = items.find(i => i.rowId === 'r1')!
    expect(botev).toMatchObject({ name: 'Магнезий', store: 'Ботев', step: 'print', left: 3, ackMine: true, changedBy: 'Наталия' })
    expect(items.find(i => i.rowId === 'r2')!.left).toBeNull()
  })

  it('the store: acknowledge and labels on the way, nothing from other stores', () => {
    const tasks = storeTasks(items, { id: 's-botev', name: 'Ботев' }, '/my-price-changes')
    expect(tasks.map(t => t.key)).toEqual(['price-store-ack-s-botev', 'price-store-coming-s-botev'])
    expect(tasks[0].title).toBe('Нова цена: Магнезий')
  })

  it('the store swaps labels once they are sent', () => {
    const sent = toItems([change()], [row({ printed_at: 'x', sent_at: 'y' })], [{ store_row_id: 'r1', user_id: 'u-seller', acked_at: 'x' }], names, { id: 'u-seller' }, NOW)
    const tasks = storeTasks(sent, { id: 's-botev', name: 'Ботев' }, '/h')
    expect(tasks.map(t => t.key)).toEqual(['price-store-swap-s-botev'])
    expect(tasks[0].title).toContain('4 бр.')
  })

  it('Офис: print (all stores), send (Варна), nothing to swap before printing its own', () => {
    const tasks = officeTasks(items, '/price-changes')
    expect(tasks.map(t => t.key)).toEqual(['price-office-print', 'price-office-send'])
    expect(tasks[0].title).toContain('14 бр.')
    expect(tasks[1].title).toContain('Варна')
  })

  it('the CEO sees what waits for approval; admins choose when the price came from elsewhere', () => {
    expect(ceoTasks([change({ status: 'waiting' })], '/p')).toHaveLength(1)
    expect(ceoTasks([change()], '/p')).toHaveLength(0)
    expect(adminTasks([change({ mode: null })], items, '/p').map(t => t.key)).toEqual(['price-admin-choose'])
    // No location held units: no stickers, nothing to choose.
    expect(adminTasks([change({ mode: null })], [], '/p')).toHaveLength(0)
    expect(adminTasks([change({ mode: null, label_kind: 'none' })], items, '/p')).toHaveLength(0)
  })
})

describe('words', () => {
  it('the store reads what happens with the old stickers', () => {
    const base = { oldPrice: 10, newPrice: 12, units: 4, left: 3, labelKind: 'full' }
    expect(storeLine({ ...base, mode: 'sellout' })).toContain('Старите 3 бр. се продават на старата цена')
    expect(storeLine({ ...base, mode: 'sellout', left: 0 })).toContain('свършиха')
    expect(storeLine({ ...base, mode: 'labels' })).toContain('Идват нови етикети')
    expect(storeLine({ ...base, mode: 'now' })).toContain('Етикетите остават стари')
    expect(storeLine({ ...base, mode: 'now', labelKind: 'none' })).toContain('без етикет')
  })
  it('up or down', () => {
    expect(direction({ old_price: 10, new_price: 12 })).toBe('up')
    expect(direction({ old_price: '12.00', new_price: 10 })).toBe('down')
    expect(direction({ old_price: null, new_price: 10 })).toBe('same')
  })
  it('„Какво следва“ names the CEO only while waiting', () => {
    const w = afterProposal({ mode: 'labels', waiting: true, name: 'Магнезий', stores: ['Ботев'], warehouse: true })
    expect(w.title).toBe('Новата цена чака одобрение')
    expect(w.next[0].who).toBe('CEO')
    const a = afterProposal({ mode: 'sellout', waiting: false, name: 'Магнезий', stores: [], warehouse: true })
    expect(a.title).toBe('Новата цена е в сила')
    expect(a.next.some(n => n.who === 'Офис')).toBe(true)
  })
})

describe('who may press what', () => {
  const seller = { admin: false, office: false, storeId: 's-botev' }
  const office = { admin: false, office: true, storeId: null }
  it('„Разбрах“ anyone at a store, never at Офис', () => {
    expect(mayOnRow(seller, { store_id: 's-varna', warehouse: false }, 'ack')).toBe(true)
    expect(mayOnRow(seller, { store_id: 's-office', warehouse: true }, 'ack')).toBe(false)
  })
  it('print and send only Офис; „Сменени“ the own store, Офис its own', () => {
    expect(mayOnRow(seller, { store_id: 's-botev', warehouse: false }, 'print')).toBe(false)
    expect(mayOnRow(office, { store_id: 's-botev', warehouse: false }, 'send')).toBe(true)
    expect(mayOnRow(seller, { store_id: 's-botev', warehouse: false }, 'done')).toBe(true)
    expect(mayOnRow(seller, { store_id: 's-varna', warehouse: false }, 'done')).toBe(false)
    expect(mayOnRow(office, { store_id: 's-office', warehouse: true }, 'done')).toBe(true)
    expect(mayOnRow(office, { store_id: 's-botev', warehouse: false }, 'done')).toBe(false)
  })
})

describe('old-price summary', () => {
  it('wrong stickers first, sellout apart, products counted once', () => {
    const base = { productId: 'p1', name: 'Магнезий', store: 'Ботев', warehouse: false, oldPrice: 10, newPrice: 12 }
    const s = oldSummary([
      { ...base, rowId: 'a', mode: 'sellout', left: 3, wrong: false },
      { ...base, rowId: 'b', mode: 'now', left: 2, wrong: true },
      { ...base, rowId: 'c', store: 'Варна', mode: 'now', left: 1, wrong: true },
    ])
    expect(s.lines.map(l => l.rowId)).toEqual(['b', 'c', 'a'])
    expect(s.wrong).toEqual({ products: 1, units: 3 })
    expect(s.sellout).toEqual({ products: 1, units: 3 })
  })
})
