/**
 * Lines in „Логове“ for things the browser wrote itself: a product from the
 * catalogue form, a store or a category in Настройки. The server
 * (POST /api/audit-logs) takes who did it from the session and the name from
 * the database, and accepts only the actions below.
 *
 * For each: the table the thing is checked against, whether only admins may
 * log it, and for a deletion that the row must be gone (its name is then the
 * only text taken from the browser).
 */
export const BROWSER_ACTIONS = {
  create_product: { table: 'products', adminOnly: false },
  update_product: { table: 'products', adminOnly: false },
  store_created: { table: 'stores', adminOnly: true },
  store_updated: { table: 'stores', adminOnly: true },
  store_activated: { table: 'stores', adminOnly: true },
  store_deactivated: { table: 'stores', adminOnly: true },
  store_distribution_on: { table: 'stores', adminOnly: true },
  store_distribution_off: { table: 'stores', adminOnly: true },
  store_external_on: { table: 'stores', adminOnly: true },
  store_external_off: { table: 'stores', adminOnly: true },
  category_created: { table: 'categories', adminOnly: true },
  category_updated: { table: 'categories', adminOnly: true },
  category_deleted: { table: 'categories', adminOnly: true, gone: true },
} as const satisfies Record<string, { table: 'products' | 'stores' | 'categories'; adminOnly: boolean; gone?: boolean }>

export type BrowserLogAction = keyof typeof BROWSER_ACTIONS

/** Best effort: the save never waits on it or fails by it. */
export function logFromBrowser(action: BrowserLogAction, entityId: string, name?: string): void {
  fetch('/api/audit-logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, entityId, name }),
    keepalive: true,
  }).catch(() => {})
}
