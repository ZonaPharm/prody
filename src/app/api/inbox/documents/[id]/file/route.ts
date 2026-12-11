import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid } from '@/lib/deliveries/api'
import { BUCKET } from '@/lib/inbox/service'

/** Types shown inside Prody (the side-by-side view). No HTML or SVG: the file came by e-mail. */
const INLINE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'])

/**
 * Opens the original file (a link valid for 5 minutes). With ?inline=1 a PDF or
 * a picture is sent from Prody itself, to be shown beside what was read.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const db = createAdminClient()
  const { data: row } = await (db.from('inbox_documents') as any).select('storage_path, file_name, mime').eq('id', id).maybeSingle()
  if (!row?.storage_path) return NextResponse.json({ error: 'Файлът не е намерен' }, { status: 404 })
  if (new URL(request.url).searchParams.get('inline') === '1') {
    const type = String(row.mime ?? '').toLowerCase().split(';')[0].trim() || (/\.pdf$/i.test(row.file_name) ? 'application/pdf' : '')
    if (!INLINE.has(type)) return NextResponse.json({ error: 'Този файл не се показва тук' }, { status: 415 })
    const { data: blob, error } = await db.storage.from(BUCKET).download(row.storage_path)
    if (error || !blob) return NextResponse.json({ error: 'Файлът не може да се отвори' }, { status: 500 })
    return new NextResponse(blob, {
      headers: {
        'Content-Type': type,
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300',
      },
    })
  }
  const { data, error } = await db.storage.from(BUCKET).createSignedUrl(row.storage_path, 300)
  if (error || !data?.signedUrl) return NextResponse.json({ error: 'Файлът не може да се отвори' }, { status: 500 })
  return NextResponse.redirect(data.signedUrl)
}
