import { NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canSell, hasRole } from '@/lib/roles'

/**
 * Server side of the касови апарати: who may do what, and the device of a store.
 * The tables are server only (service_role); the browser never reads them directly.
 */

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>

export type FiscalUser = { id: string; email: string; display_name: string; isAdmin: boolean; store_id: string | null }

export type FiscalGate =
  | { ok: true; user: FiscalUser; supabase: Supabase }
  | { ok: false; response: NextResponse }

/** 401 without a session, 403 for a deactivated account, and for whoever may not sell (or, adminOnly, is not an admin). */
export async function fiscalGate(opts: { adminOnly?: boolean } = {}): Promise<FiscalGate> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const { data: profile } = await (supabase.from('users') as any).select('*').eq('id', user.id).single()
  if (!profile || profile.is_active === false) {
    return { ok: false, response: NextResponse.json({ error: 'Акаунтът е деактивиран' }, { status: 403 }) }
  }
  const isAdmin = hasRole(profile, 'admin')
  if (opts.adminOnly ? !isAdmin : !canSell(profile)) {
    return { ok: false, response: NextResponse.json({ error: opts.adminOnly ? 'Само администратор може да прави това' : 'Нямате роля Продавач' }, { status: 403 }) }
  }
  return {
    ok: true,
    user: { id: profile.id, email: profile.email, display_name: profile.display_name, isAdmin, store_id: profile.store_id ?? null },
    supabase,
  }
}

/** The store is one this person may see (RLS on stores decides, as for the till). */
export async function storeAllowed(supabase: Supabase, storeId: string): Promise<boolean> {
  const { data } = await (supabase.from('stores') as any).select('id').eq('id', storeId).maybeSingle()
  return !!data
}

/** What the till needs to reach a store's device. */
export interface TillDevice {
  id: string
  store_id: string
  printer_id: string
  serial_number: string
  bridge_url: string
  operator: string | null
  operator_password: string | null
  model: string | null
  /** The card terminal is wired to the device: a card payment makes the device send the sum to it. */
  card_terminal: boolean
  /** Card payments are typed on the bank terminal by hand (migration 20270107_fiscal_card_manual); false before it. */
  card_manual: boolean
  /** The store's text at the end of the receipt (migration 20261220_receipt_footer); [] before it. */
  receipt_footer: string[]
  receipt_seller_line: boolean
}

const DEVICE_COLUMNS = 'id, store_id, printer_id, serial_number, bridge_url, operator, operator_password, model, card_terminal'
export const RECEIPT_TEXT_COLUMNS = 'receipt_footer, receipt_seller_line'
export const CARD_MANUAL_COLUMN = 'card_manual'

/**
 * Columns added after the table, newest first: each is dropped from the read while
 * the database answers 42703 (its migration not run yet), so the till keeps printing.
 */
const LATER_COLUMNS = [CARD_MANUAL_COLUMN, RECEIPT_TEXT_COLUMNS]

/** A device row read with or without the later columns. */
function withReceiptText<T extends object>(row: T): T & { receipt_footer: string[]; receipt_seller_line: boolean; card_manual: boolean } {
  const r = row as T & { receipt_footer?: string[] | null; receipt_seller_line?: boolean | null; card_manual?: boolean | null }
  return { ...row, receipt_footer: r.receipt_footer ?? [], receipt_seller_line: !!r.receipt_seller_line, card_manual: !!r.card_manual }
}

/**
 * Reads device rows with the columns added later (receipt text 20261220, card_manual
 * 20270107). A column whose migration has not run is missing (42703): the rows are
 * read again without it, so the till keeps printing receipts.
 */
export async function readDevices<T extends object>(
  query: (columns: string) => PromiseLike<{ data: T | T[] | null; error: { code?: string } | null }>,
  columns: string,
): Promise<{ data: T | T[] | null; error: { code?: string } | null }> {
  for (let i = 0; i < LATER_COLUMNS.length; i++) {
    const res = await query([columns, ...LATER_COLUMNS.slice(i)].join(', '))
    if (!res.error || res.error.code !== '42703') return res
  }
  return query(columns)
}

/** The store's active fiscal device, or null: then the till sells as before, without a receipt. */
export async function tillDevice(storeId: string): Promise<TillDevice | null> {
  try {
    const admin = createAdminClient()
    const { data, error } = await readDevices<TillDevice>(columns => (admin.from('fiscal_devices') as any)
      .select(columns)
      .eq('store_id', storeId)
      .eq('is_active', true)
      .maybeSingle(), DEVICE_COLUMNS)
    // Before the migration the table is not there: no device anywhere.
    if (error) return null
    return data ? withReceiptText(data as TillDevice) : null
  } catch (err) {
    // The till must open whatever happens here; it then sells without a receipt.
    console.error('tillDevice failed:', err)
    return null
  }
}

export async function deviceById(id: string): Promise<(TillDevice & { is_active: boolean }) | null> {
  const admin = createAdminClient()
  const { data } = await readDevices<TillDevice & { is_active: boolean }>(columns => (admin.from('fiscal_devices') as any)
    .select(columns)
    .eq('id', id)
    .maybeSingle(), DEVICE_COLUMNS + ', is_active')
  return data ? withReceiptText(data as TillDevice & { is_active: boolean }) : null
}

/** The admin's message for a failed device insert or update. */
export function deviceErrorText(error: { code?: string; message?: string }): string {
  if (error.code === '23505') {
    return error.message?.includes('serial') ? 'Този касов апарат вече е добавен' : 'Магазинът вече има включен касов апарат'
  }
  // A column the write names is not there: 42703 from Postgres, PGRST204 from PostgREST
  // (migration 20261220_receipt_footer or 20270107_fiscal_card_manual not run).
  if (error.code === '42703' || error.code === 'PGRST204') {
    return error.message?.includes('card_manual')
      ? '„Карти на ръка“ още не е включено в базата (миграцията не е пусната)'
      : 'Текстът на бона още не е включен в базата (миграцията не е пусната)'
  }
  return 'Касовият апарат не можа да се запише'
}
