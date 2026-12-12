/**
 * Tables in the in-app JSON backup (src/lib/backup.ts), in foreign-key order:
 * every table comes after the tables it references, so a restore that inserts
 * them in this order rarely meets a missing parent. Two exceptions no order can
 * fix: deliveries ↔ supplier_orders reference each other, and users,
 * audit_logs, stock_requests, request_events and request_notes reference
 * auth.users, which this backup does not hold. Restore with
 * `set session_replication_role = replica` (no FK checks, no triggers) and
 * the order stops mattering — see docs/BACKUP-RESTORE.md.
 *
 * This is the SECOND backup. The full one (GitHub Action „Пълен бекъп на
 * базата“, scripts/full-backup/) dumps the whole database, auth included, and
 * finds new tables by itself. This list does not: backup-tables.test.ts fails
 * when a migration creates a table that is neither here nor in NOT_BACKED_UP.
 */
export const TABLES = [
  'categories',
  'stores',
  'users',
  'cash_closes',
  'ceo_settings',
  'ai_assistant_settings',
  'ai_assistant_access',
  'products',
  'product_images',
  'labels',
  'label_sheet_profiles',
  'suppliers',
  'supplier_orders',
  'supplier_order_items',
  'supplier_order_plan',
  'deliveries',
  'delivery_items',
  'delivery_item_plan',
  'trips',
  'shipments',
  'shipment_lines',
  'delivery_signals',
  'delivery_events',
  'meetings',
  'meeting_invitees',
  'meeting_joins',
  'meeting_recordings',
  'notifications',
  'stock_batches',
  'sale_groups',
  'sales',
  'stock_movement_fixes',
  'stock_movements',
  'stock_requests',
  'request_events',
  'request_notes',
  'stock_corrections',
  'stock_counts',
  'stock_count_lines',
  'stock_ledger_baseline',
  'sales_hints',
  'expiry_checks',
  'fiscal_devices',
  'fiscal_unp_blocks',
  'fiscal_receipts',
  'fiscal_documents',
  'fiscal_operations',
  'store_targets',
  'task_deadlines',
  'task_claims',
  'task_reminders',
  'manual_tasks',
  'ceo_suggestions',
  'store_pickups',
  'leave_allowances',
  'leave_requests',
  'leave_substitutes',
  'ai_conversations',
  'ai_messages',
  'ai_usage',
  'ai_actions',
  'inbox_settings',
  'inbox_messages',
  'inbox_documents',
  'inbox_senders',
  'inbox_product_links',
  'inbox_supplier_hints',
  'email_settings',
  'umami_settings',
  'umami_sites',
  'discord_settings',
  'shop_stock_settings',
  'audit_logs',
  'backup_runs',
  'app_errors',
] as const

/**
 * Tables a migration creates that are deliberately left out of the JSON backup
 * (they are still in the full backup). Empty today.
 */
export const NOT_BACKED_UP: readonly string[] = []

/**
 * The backup pages through each table in a fixed order, so pages neither
 * overlap nor skip rows. Most tables have an id; these have a composite or
 * other primary key instead.
 */
export const ORDER_BY: Record<string, readonly string[]> = {
  ai_assistant_access: ['user_id'],
  supplier_order_plan: ['order_id', 'product_id', 'store_id'],
  store_targets: ['store_id', 'month'],
  task_deadlines: ['kind'],
  task_claims: ['kind', 'ref_id'],
  sales_hints: ['store_id', 'day', 'slot'],
  meeting_invitees: ['meeting_id', 'user_id'],
  leave_substitutes: ['user_id', 'substitute_id'],
  leave_allowances: ['user_id', 'year'],
  stock_ledger_baseline: ['product_id', 'store_id'],
  inbox_senders: ['email'],
  inbox_product_links: ['supplier_id', 'doc_key'],
  inbox_supplier_hints: ['supplier_id'],
  umami_sites: ['website_id'],
}

export function orderColumns(table: string): readonly string[] {
  return ORDER_BY[table] ?? ['id']
}
