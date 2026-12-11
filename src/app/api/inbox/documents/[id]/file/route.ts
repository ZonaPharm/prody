import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid } from '@/lib/deliveries/api'
import { BUCKET } from '@/lib/inbox/service'

/** Opens the original file (a link valid for 5 minutes). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const db = createAdminClient()
  const { data: row } = await (db.from('inbox_documents') as any).select('storage_path, file_name').eq('id', id).maybeSingle()
  if (!row?.storage_path) return NextResponse.json({ error: 'Файлът не е намерен' }, { status: 404 })
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(row.storage_path, 300)
  if (error || !data?.signedUrl) return NextResponse.json({ error: 'Файлът не може да се отвори' }, { status: 500 })
  return NextResponse.redirect(data.signedUrl)
}
