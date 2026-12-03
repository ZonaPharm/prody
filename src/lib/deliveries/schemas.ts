import { z } from 'zod'
import { supplierEmailsSchema } from '@/lib/supplier-orders/schemas'
import { LABEL_KINDS } from '@/lib/label-kind'
import { LOT_MAX, parseExpiry } from '@/lib/products/lots'

/**
 * What the delivery API routes accept. Checked on the server before anything
 * reaches the database; the database functions check the stock rules again.
 */

const id = z.guid('Невалиден идентификатор')
/** Партида: up to LOT_MAX characters; empty means none. */
export const lotNumber = z.string().trim().max(LOT_MAX, `Партидата е най-много ${LOT_MAX} знака`).nullable().optional()
/** Срок на годност as YYYY-MM-DD, a real date between 2000 and 2099; null means none. */
export const expiryDate = z
  .string()
  .refine(v => { const p = parseExpiry(v); return p.ok && p.iso === v }, 'Срокът на годност не е дата')
  .nullable()
  .optional()

export const lotSchema = z.object({ lot_number: lotNumber, expiry_date: expiryDate })

const units = (max = 1_000_000) => z.number().int('Цяло число бройки').min(0).max(max)

export const draftItemSchema = z.object({
  id: id.nullable().optional(),
  key: z.string().max(64).optional(),
  product_id: id,
  supplier_id: id.nullable().optional(),
  doc_number: z.string().trim().max(100).nullable().optional(),
  /** Партида, по желание. */
  lot_number: lotNumber,
  /** Срок на годност, по желание: YYYY-MM-DD. */
  expiry_date: expiryDate,
  pack_size: z.number().int().min(1, 'Кутията е поне 1 бр.').max(100_000).default(1),
  quantity: z.number().int('Количеството е цяло число').min(1, 'Количеството е поне 1').max(1_000_000),
  unit_cost: z.number().min(0, 'Доставната цена не може да е отрицателна').max(1_000_000),
  needs_label: z.boolean().nullable().optional(),
  /** Set only when changed on the entry screen; written to the product. */
  label_kind: z.enum(LABEL_KINDS).nullable().optional(),
  plan: z.array(z.object({ store_id: id, planned_qty: units() })).max(100).default([]),
})

export const draftSaveSchema = z.object({
  id: id.nullable().optional(),
  expected_updated_at: z.iso.datetime({ offset: true }).nullable().optional(),
  draft: z.object({
    order_ref: z.string().trim().max(100).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    items: z.array(draftItemSchema).max(3000, 'Най-много 3000 реда в една доставка'),
  }),
})
export type DraftSave = z.infer<typeof draftSaveSchema>
export type DraftItem = z.infer<typeof draftItemSchema>

export const RECEIVE_SIGNAL_REASONS = ['short', 'damaged', 'wrong_product', 'missing', 'other'] as const

export const receiveSchema = z
  .object({
    lines: z.array(z.object({ item_id: id, qty: z.number().int().min(1).max(1_000_000) })).max(3000).default([]),
    signals: z
      .array(
        z.object({
          item_id: id,
          reason: z.enum(RECEIVE_SIGNAL_REASONS),
          qty_expected: units().nullable().optional(),
          qty_actual: units().nullable().optional(),
          note: z.string().trim().max(500).nullable().optional(),
        }),
      )
      .max(3000)
      .default([]),
  })
  .refine(v => v.lines.length > 0 || v.signals.length > 0, {
    message: 'Нищо не е отметнато: отметнете получените редове или отбележете „Не е наред“',
  })
  .refine(v => v.signals.every(s => s.reason !== 'other' || (s.note && s.note.length > 0)), {
    message: 'За причина „Друго“ напишете кратка бележка',
  })
export type ReceiveInput = z.infer<typeof receiveSchema>

export const planUpdateSchema = z.object({
  rows: z.array(z.object({ store_id: id, planned_qty: units() })).min(1, 'Няма редове за плана').max(100),
})

export const cancelSchema = z.object({
  reason: z.string().trim().min(3, 'Напишете причина (поне 3 знака)').max(500),
  /** Delivery cancel only: go ahead although a store has already sold part of it. */
  accept_short: z.boolean().optional(),
})

export const newProductSchema = z.object({
  name: z.string().trim().min(2, 'Името е поне 2 знака').max(200),
  price: z.number().positive('Продажната цена трябва да е над 0').max(1_000_000),
  category_id: id.nullable().optional(),
  supplier_id: id.nullable().optional(),
  needs_label: z.boolean().default(true),
  label_kind: z.enum(LABEL_KINDS).nullable().optional(),
})

export const supplierCreateSchema = z.object({
  name: z.string().trim().min(1, 'Въведете име').max(120),
  notes: z.string().trim().max(1000).nullable().optional(),
})

export const supplierUpdateSchema = z
  .object({
    name: z.string().trim().min(1, 'Въведете име').max(120).optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    is_active: z.boolean().optional(),
    // Orders to suppliers (migration 20261112_supplier_orders).
    order_emails: supplierEmailsSchema.optional(),
    contact_name: z.string().trim().max(120).nullable().optional(),
    phone: z.string().trim().max(60).nullable().optional(),
  })
  .refine(v => Object.keys(v).length > 0, { message: 'Няма промени' })

// ---------------------------------------------------------------------------
// Phase 3: labelling, trips, packing, the driver, the store, the problems.
// ---------------------------------------------------------------------------

const note = z.string().trim().max(500).nullable().optional()
const needsNote = (s: { reason?: string; note?: string | null }) => s.reason !== 'other' || !!(s.note && s.note.length > 0)
const OTHER_NOTE = { message: 'За причина „Друго“ напишете кратка бележка' }

export const STEP_SIGNAL_REASONS = ['damaged', 'wrong_label', 'wrong_product', 'missing', 'other'] as const

const stepSignal = {
  reason: z.enum(STEP_SIGNAL_REASONS),
  qty_expected: units().nullable().optional(),
  qty_actual: units().nullable().optional(),
  note,
}

export const readySchema = z
  .object({
    rows: z
      .array(
        z
          .object({
            item_id: id,
            qty: z.number().int().min(1).max(1_000_000),
            // Part of a line: where these units go (store_id null = Офис), inside the plan.
            split: z
              .array(z.object({ store_id: id.nullable(), qty: z.number().int().min(1, 'Всяка част е поне 1 бр.').max(1_000_000) }))
              .max(100)
              .optional(),
          })
          .refine(r => !r.split?.length || r.split.reduce((n, p) => n + p.qty, 0) === r.qty, {
            message: 'Разпределението трябва да е точно колкото етикетираните бройки',
          })
          .refine(r => !r.split || new Set(r.split.map(p => p.store_id ?? 'office')).size === r.split.length, {
            message: 'Обект се повтаря в разпределението',
          }),
      )
      .max(5000)
      .default([]),
    signals: z.array(z.object({ item_id: id, ...stepSignal }).refine(needsNote, OTHER_NOTE)).max(5000).default([]),
  })
  .refine(v => v.rows.length > 0 || v.signals.length > 0, {
    message: 'Нищо не е отметнато: отметнете етикетираните редове или отбележете „Не е наред“',
  })

/** The day (YYYY-MM-DD) and optional hour (HH:MM) a trip is to leave, and who drives it. */
const planDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Невалидна дата')
const planTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Невалиден час')
const tripPlan = {
  driver_id: id.nullable().optional(),
  planned_date: planDate.nullable().optional(),
  planned_time: planTime.nullable().optional(),
}

export const tripCreateSchema = z.object({
  store_ids: z.array(id).min(1, 'Изберете поне един обект').max(100),
  notes: z.string().trim().max(500).nullable().optional(),
  ...tripPlan,
})

/** "Шофьор и ден" of a trip that has not left. All three are set as sent (null clears). */
export const tripPlanSchema = z.object({
  driver_id: id.nullable(),
  planned_date: planDate.nullable(),
  planned_time: planTime.nullable(),
})

export const notificationsReadSchema = z.object({
  ids: z.array(id).max(500).optional(),
})

export const tripCancelSchema = cancelSchema

/** "Добави в курса": the stores whose newly ready units go into an open trip. */
export const tripAddSchema = z.object({
  store_ids: z.array(id).min(1, 'Изберете поне един обект').max(100),
})

/**
 * "Добави от Офис": products from Office stock (no delivery) into one store's shipment
 * of an open trip, or of a new trip when trip_id is null.
 */
export const officeAddSchema = z.object({
  trip_id: id.nullable().optional(),
  store_id: id,
  lines: z
    .array(z.object({ product_id: id, qty: z.number().int('Цяло число бройки').min(1, 'Бройката е поне 1').max(100_000) }))
    .min(1, 'Добавете поне един продукт')
    .max(200)
    .refine(l => new Set(l.map(x => x.product_id)).size === l.length, { message: 'Продукт се повтаря: въведете го веднъж с общия брой' }),
})
export type OfficeAddInput = z.infer<typeof officeAddSchema>

/** "Махни от курса": one store's shipment leaves a trip that has not left. */
export const shipmentRemoveSchema = cancelSchema

/**
 * Our own driver signs with their account and password. A courier trip has no
 * driver of ours: the person in Офис who hands the boxes over sends it, so both
 * fields are optional here and the route asks for them only without a courier.
 */
export const tripSendSchema = z.object({
  driver_id: id.optional(),
  password: z.string().max(200).optional(),
}).refine(b => !b.driver_id || !!b.password, { message: 'Шофьорът въвежда паролата си', path: ['password'] })

/** "Кой носи": our own driver (null) or a courier company. */
export const tripCarrierSchema = z.object({
  carrier: z.enum(['speedy', 'econt', 'pigeon']).nullable(),
})

const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Час като 09:30')

/** "Предаване" of a courier trip: drop off at an office or the courier comes; who, when. */
export const tripHandoverSchema = z.object({
  mode: z.enum(['dropoff', 'pickup']).nullable(),
  person_id: id.nullable(),
  date: planDate.nullable(),
  from: hhmmSchema.nullable(),
  to: hhmmSchema.nullable(),
  office_code: z.string().trim().max(40).nullable().optional(),
  office_name: z.string().trim().max(200).nullable().optional(),
}).refine(b => !b.from || !b.to || b.from < b.to, { message: 'Часът „от“ трябва да е преди часа „до“', path: ['to'] })

/** "Създай товарителница": the weight of all the boxes, optional. */
export const waybillCreateSchema = z.object({
  weight_kg: z.number().positive('Теглото е над 0').max(1000, 'Теглото е до 1000 кг').nullable().optional(),
})

/** "Вземи от куриера": what to take at delivery and where it goes; an empty note clears it. */
export const shipmentCollectSchema = z.object({
  note: z.string().trim().max(300, 'Описанието е до 300 знака'),
  to_store_id: id.nullable(),
}).refine(b => !b.note || !!b.to_store_id, { message: 'Изберете къде отива взетото', path: ['to_store_id'] })

/** The waybill of a courier shipment, typed by hand until the courier's API fills it in. */
export const shipmentWaybillSchema = z.object({
  number: z.string().trim().max(40, 'Номерът е до 40 знака')
    .regex(/^[A-Za-z0-9-]*$/, 'Номерът на товарителницата може да има само цифри, латински букви и тире'),
  price: z.number().min(0, 'Цената не може да е отрицателна').max(100_000).nullable().optional(),
})

export const packSchema = z.object({
  lines: z.array(z.object({ line_id: id, qty: units() })).min(1, 'Няма редове').max(5000),
  box_count: z.number().int('Цяло число кашони').min(1, 'Поне 1 кашон').max(10_000),
  signals: z.array(z.object({ line_id: id, ...stepSignal }).refine(needsNote, OTHER_NOTE)).max(5000).default([]),
})

export const STORE_SIGNAL_REASONS = ['short', 'damaged', 'wrong_product', 'missing', 'other'] as const

export const confirmSchema = z.object({
  lines: z
    .array(
      z
        .object({
          line_id: id,
          received_qty: units(),
          reason: z.enum(STORE_SIGNAL_REASONS).optional(),
          note,
        })
        .refine(needsNote, OTHER_NOTE),
    )
    .min(1, 'Няма редове')
    .max(5000),
})

/** "Поправи приемането": only the lines that change, and why. */
export const correctReceiptSchema = z.object({
  lines: z
    .array(z.object({ line_id: id, received_qty: units() }))
    .min(1, 'Няма редове за поправка')
    .max(3000),
  note: z.string().trim().min(3, 'Напишете защо поправяте').max(500),
})

export const SIGNAL_RESOLUTIONS = ['corrected', 'returned_to_supplier', 'found', 'other'] as const

export const resolveSchema = z.object({
  resolution: z.enum(SIGNAL_RESOLUTIONS, 'Изберете решение'),
  note: z.string().trim().max(500).nullable().optional(),
})

/** The first problem as one Bulgarian sentence, for a 400 answer. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0]
  if (!issue) return 'Невалидни данни'
  return issue.message || 'Невалидни данни'
}
