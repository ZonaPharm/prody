import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, parseBody } from '@/lib/deliveries/api'
import { logAction } from '@/lib/audit'

const schema = z.object({
  supplier_id: z.guid(),
  hint: z.string().trim().max(2000),
})

/**
 * „Указание за AI“ for one supplier's documents (e.g. „количеството е в кутии
 * по 10 бр.“). It goes with every next document of this supplier.
 */
export async function POST(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const body = await parseBody(request, schema)
  if (!body.ok) return body.response
  const db = createAdminClient()
  const { error } = await (db.from('inbox_supplier_hints') as any).upsert(
    { supplier_id: body.data.supplier_id, hint: body.data.hint || null, updated_by: gate.user.id, updated_at: new Date().toISOString() },
    { onConflict: 'supplier_id' },
  )
  if (error) {
    console.error('inbox hint save failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Указанието не можа да се запише' }, { status: 500 })
  }
  await logAction({ action: 'inbox_hint_saved', userId: gate.user.id, userName: gate.user.display_name, entityType: 'supplier', entityId: body.data.supplier_id, details: body.data.hint.slice(0, 200) })
  return NextResponse.json({ ok: true })
}

export async function GET(request: Request) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const id = new URL(request.url).searchParams.get('supplier_id')
  if (!id || !z.guid().safeParse(id).success) return NextResponse.json({ hint: '' })
  const { data } = await (createAdminClient().from('inbox_supplier_hints') as any).select('hint').eq('supplier_id', id).maybeSingle()
  return NextResponse.json({ hint: data?.hint ?? '' })
}
