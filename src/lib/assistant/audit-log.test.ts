import { describe, expect, it } from 'vitest'
import { auditItems } from './audit-log'

describe('auditItems', () => {
  it('shows question, look-ups (refused ones marked) and answer in order', () => {
    const rows = [
      { role: 'user', display: 'Колко продаде Мария?', content: [{ role: 'user', content: 'Колко продаде Мария?' }], created_at: '2026-12-06T10:00:00Z' },
      { role: 'assistant', display: null, created_at: '2026-12-06T10:00:01Z', content: [{ role: 'assistant', content: null, tool_calls: [
        { id: 'c1', function: { name: 'sales_summary', arguments: '{"from":"2026-12-06"}' } },
        { id: 'c2', function: { name: 'out_of_scope', arguments: '{"topic":"продажби на колега"}' } },
      ] }] },
      { role: 'user', display: null, created_at: '2026-12-06T10:00:02Z', content: [
        { role: 'tool', tool_call_id: 'c2', content: '{"ok":true}' },
        { role: 'tool', tool_call_id: 'c1', content: '{"error":"Няма инструмент sales_summary."}' },
      ] },
      { role: 'assistant', display: 'Това не е достъпно за Вас.', content: [], created_at: '2026-12-06T10:00:03Z' },
    ]
    const items = auditItems(rows)
    expect(items.map(i => i.type)).toEqual(['question', 'tool', 'tool', 'result', 'result', 'answer'])
    expect(items[1]).toMatchObject({ name: 'sales_summary', refused: true })
    expect(items[2]).toMatchObject({ name: 'out_of_scope', refused: false })
  })
})
