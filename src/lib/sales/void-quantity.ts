/**
 * How many units of a sale row a сторно takes back. Without a number (old
 * pages, a row of 1) the whole row, as before; a part of it goes through the
 * partial сторно (void_sale_units, migration 20261221), which splits the row.
 */
export type VoidQuantity =
  | { ok: true; part: false; quantity: number }
  | { ok: true; part: true; quantity: number }
  | { ok: false; error: string }

export function voidQuantity(rowQuantity: number, requested: unknown): VoidQuantity {
  if (requested === undefined || requested === null) return { ok: true, part: false, quantity: rowQuantity }
  if (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 1) {
    return { ok: false, error: 'Броят за сторно трябва да е цяло число от 1 нагоре' }
  }
  if (requested > rowQuantity) {
    return { ok: false, error: `На реда има само ${rowQuantity} бр.` }
  }
  return { ok: true, part: requested < rowQuantity, quantity: requested }
}
