/**
 * products.label_kind arrives with the migration 20261112_product_label_kind.sql.
 * Until that migration has run in a database (staging first, then production),
 * the screens must keep working on needs_label alone instead of failing to load:
 * a read retries without the column, a write leaves it out. labelKindOf() already
 * falls back to needs_label when label_kind is missing.
 */

type PgError = { code?: string; message?: string } | null | undefined

/** The database does not have products.label_kind yet. */
export function missingLabelKind(error: unknown): boolean {
  const e = error as PgError
  if (!e) return false
  // 42703: undefined column (select, filter); PGRST204: column not in the schema cache (insert, update).
  return (e.code === '42703' || e.code === 'PGRST204') && /label_kind/.test(e.message ?? '')
}

/** The same column list without label_kind. */
export function withoutLabelKind(columns: string): string {
  return columns.replace(/,\s*label_kind\b/g, '').replace(/\blabel_kind\s*,\s*/g, '')
}

/** Runs a read with label_kind, and once more without it if the column is not there yet. */
export async function selectWithLabelKind<T>(
  columns: string,
  run: (columns: string) => PromiseLike<{ data: T; error: unknown }>,
): Promise<{ data: T; error: unknown }> {
  const first = await run(columns)
  if (!missingLabelKind(first.error)) return first
  return run(withoutLabelKind(columns))
}

const MISSING_FUNCTION = new Set(['PGRST202', '42883'])

/**
 * The server's write of a product's label kind. Through set_products_label_kind
 * (migration 20261201_label_kind_change), which also tells the database who changed it:
 * a change across "Пълен етикет" then reaches the received units of the deliveries
 * (back to "Етикетиране" or out of it), signed by that user. Before that migration has
 * run: a plain update, as before.
 */
export async function setProductsLabelKind(
  db: any,
  userId: string,
  productIds: string[],
  kind: string,
): Promise<{ error: unknown }> {
  if (productIds.length === 0) return { error: null }
  const { error } = await db.rpc('set_products_label_kind', { p_user: userId, p_product_ids: productIds, p_kind: kind })
  if (!error) return { error: null }
  const e = error as PgError
  if (!MISSING_FUNCTION.has(e?.code ?? '') || !/set_products_label_kind/.test(e?.message ?? '')) return { error }
  const plain = await db.from('products').update({ label_kind: kind }).in('id', productIds).neq('label_kind', kind)
  return { error: plain.error ?? null }
}
