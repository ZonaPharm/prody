import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deviceById, fiscalGate, storeAllowed } from '@/lib/fiscal/server'
import { fiscalDocumentsSchema } from '@/lib/fiscal/schemas'
import { firstIssue } from '@/lib/deliveries/schemas'
import { nextDocToRead } from '@/lib/fiscal/documents'

/**
 * The device's own copies of its documents (КЛЕН), read by the till on the store's
 * computer. GET: from which number the till should read on. POST: keep what it read.
 */

async function allowedDevice(gate: Extract<Awaited<ReturnType<typeof fiscalGate>>, { ok: true }>, deviceId: string | null) {
  if (!deviceId) return { error: NextResponse.json({ error: 'Липсва касов апарат' }, { status: 400 }) }
  const device = await deviceById(deviceId).catch(() => null)
  if (!device) return { error: NextResponse.json({ error: 'Касовият апарат не е намерен' }, { status: 404 }) }
  if (!(await storeAllowed(gate.supabase, device.store_id))) {
    return { error: NextResponse.json({ error: 'Нямате достъп до този магазин' }, { status: 403 }) }
  }
  return { device }
}

export async function GET(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response
  const found = await allowedDevice(gate, new URL(request.url).searchParams.get('device_id'))
  if ('error' in found) return found.error
  const from = await nextDocToRead(createAdminClient(), found.device.id)
  return NextResponse.json({ from })
}

export async function POST(request: Request) {
  const gate = await fiscalGate()
  if (!gate.ok) return gate.response
  const parsed = fiscalDocumentsSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error) }, { status: 400 })
  const found = await allowedDevice(gate, parsed.data.device_id)
  if ('error' in found) return found.error

  const admin = createAdminClient()
  const rows = parsed.data.documents.map(d => ({
    device_id: found.device.id,
    store_id: found.device.store_id,
    doc_number: d.doc_number,
    doc_type: d.doc_type,
    doc_datetime: d.doc_datetime,
    doc_date: d.doc_date,
    z_number: d.z_number,
    lines: d.lines,
    read_by: gate.user.id,
  }))
  // A document read twice is kept once (ON CONFLICT DO NOTHING): the first copy stands.
  const { error } = await (admin.from('fiscal_documents') as any)
    .upsert(rows, { onConflict: 'device_id,doc_number', ignoreDuplicates: true })
  if (error) {
    console.error('fiscal_documents insert failed:', JSON.stringify(error))
    return NextResponse.json({ error: 'Не можа да се запише' }, { status: 500 })
  }
  return NextResponse.json({ success: true, saved: rows.length })
}
