import { z } from 'zod'

/**
 * Изписване към клиент (20261226_client_dispatch): a big client takes goods from
 * Офис or a външен склад (Телекомплект). Checked here in Bulgarian, again in the
 * database (dispatch_to_client).
 */
const id = z.guid('Невалиден идентификатор')

export const dispatchLineSchema = z.object({
  product_id: id,
  qty: z.number().int('Бройките са цяло число').min(1, 'Бройките са поне 1').max(1_000_000),
  unit_price: z.number().min(0, 'Цената не може да е отрицателна').max(1_000_000).nullable().optional(),
})

export const dispatchSchema = z.object({
  store_id: id,
  client_name: z.string().trim().min(1, 'Напишете клиента').max(200, 'Клиентът е най-много 200 знака'),
  invoice_ref: z.string().trim().max(100, 'Фактурата е най-много 100 знака').nullable().optional(),
  note: z.string().trim().max(1000, 'Бележката е най-много 1000 знака').nullable().optional(),
  lines: z.array(dispatchLineSchema).min(1, 'Добавете поне един продукт').max(500),
})

export const cancelDispatchSchema = z.object({
  reason: z.string().trim().min(1, 'Напишете защо се отменя').max(500),
})

export function formatDispatchNumber(n: number | null | undefined): string {
  return n == null ? '' : `И-${String(n).padStart(6, '0')}`
}
