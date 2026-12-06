import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fiscalGate, storeAllowed } from '@/lib/fiscal/server'
import { fiscalDay, sofiaDay } from '@/lib/fiscal/documents'

/**
 * A store's day on its касов апарат: X/Z reports as the device printed them, and the
 * card payments to compare with the terminal's day close. A seller sees the stores
 * the till lets them sell in; an admin any store.
 */
export async function GET(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response
  const sp = new URL(request.url).searchParams
  const storeId = sp.get('store_id') ?? ''
  const date = sp.get('date') || sofiaDay(new Date())
  if (!/^[0-9a-f-]{36}$/i.test(storeId) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: 'Невалидни данни' }, { status: 400 })
  }
  if (!gate.user.isAdmin && gate.user.store_id !== storeId && !(await storeAllowed(gate.supabase, storeId))) {
    return NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 })
  }
  return NextResponse.json(await fiscalDay(createAdminClient() as any, storeId, date))
}
