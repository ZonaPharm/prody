import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { fiscalGate } from '@/lib/fiscal/server'
import { receiptsForGroup } from '@/lib/fiscal/documents'

/**
 * The receipt of a till sale (and its сторно), with the device's own text when the
 * till has read it. Admins see any; a seller sees the receipts of their own sales.
 */
export async function GET(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response
  const group = new URL(request.url).searchParams.get('sale_group_id') ?? ''
  if (!/^[0-9a-f-]{36}$/i.test(group)) return NextResponse.json({ error: 'Невалидна продажба' }, { status: 400 })

  const admin = createAdminClient()
  if (!gate.user.isAdmin) {
    const { data: own } = await (admin.from('sales') as any)
      .select('id').eq('sale_group_id', group).eq('sold_by', gate.user.id).limit(1).maybeSingle()
    if (!own) return NextResponse.json({ error: 'Нямате достъп до тази продажба' }, { status: 403 })
  }
  const found = await receiptsForGroup(admin as any, group)
  if (!found) return NextResponse.json({ receipts: [] })
  return NextResponse.json({ receipts: found.receipts })
}
