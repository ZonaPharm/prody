import { z } from 'zod'

/** What POST /api/ceo/suggestions accepts: the CEO's decision on one proposal. */

const id = z.guid('Невалиден идентификатор')
const qty = z.number().int().min(1).max(1_000_000)
const reason = z.string().trim().max(500).optional().nullable()

export const decisionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('order'),
    decision: z.enum(['approve', 'reject']),
    supplier_id: id,
    lines: z.array(z.object({
      product_id: id,
      qty,
      plan: z.array(z.object({ store_id: id, planned_qty: z.number().int().min(0).max(1_000_000) })).max(100).default([]),
    })).min(1, 'Изберете поне един продукт').max(500),
    reason,
  }),
  z.object({
    kind: z.literal('transfer'),
    decision: z.enum(['approve', 'reject']),
    from_store_id: id,
    to_store_id: id,
    lines: z.array(z.object({ product_id: id, qty, name: z.string().max(300).optional() })).min(1, 'Изберете поне един продукт').max(200),
    reason,
  }),
])
export type Decision = z.infer<typeof decisionSchema>
