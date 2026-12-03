import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid } from '@/lib/deliveries/api'
import { waybillLabel } from '@/lib/couriers/service'
import { CourierError } from '@/lib/couriers/types'

/** The courier's label for the boxes, to print: a PDF, or the courier's own page with it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Пратката не е намерена' }, { status: 404 })
  try {
    const { number, label } = await waybillLabel(createAdminClient(), id)
    if ('url' in label) return NextResponse.redirect(label.url, 302)
    return new NextResponse(label.pdf, {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="tovaritelnica-${number}.pdf"` },
    })
  } catch (e) {
    const text = e instanceof CourierError ? e.message : 'Етикетът не беше получен'
    if (!(e instanceof CourierError)) console.error('waybill label failed:', e instanceof Error ? e.message : e)
    // Opened in a new tab: a short page in words, not JSON.
    return new NextResponse(`<!doctype html><meta charset="utf-8"><title>Етикет</title><p style="font:16px sans-serif;padding:24px">${text.replace(/</g, '&lt;')}</p>`,
      { status: e instanceof CourierError ? 400 : 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}
