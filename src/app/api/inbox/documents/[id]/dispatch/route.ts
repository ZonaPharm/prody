import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate, isUuid, parseBody } from '@/lib/deliveries/api'
import { dispatchReady, dispatchSchema, dispatchStores, documentToDispatch, rememberedStore, stockAt } from '@/lib/inbox/dispatch'

/**
 * GET: where the goods can come from (Офис, external storages), how many of each
 * product they have (?products=id,id), and the store this client took from last time.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const url = new URL(request.url)
  const products = (url.searchParams.get('products') ?? '').split(',').filter(isUuid).slice(0, 500)
  const db = createAdminClient()
  const stores = await dispatchStores(db)
  const [stock, remembered, ready] = await Promise.all([
    stockAt(db, products, stores.map(s => s.id)),
    rememberedStore(db, url.searchParams.get('client')),
    dispatchReady(db),
  ])
  return NextResponse.json({ stores, stock, remembered, ready })
}

const NOT_READY = 'Изписването към клиент още не е пуснато: идва заедно с „Към клиент“ (Телекомплект). Нищо не е променено.'

/** „Изпиши към клиента“: one button, after „Какво ще стане“. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await deliveriesGate({ adminOnly: true, ceoOnly: true })
  if (!gate.ok) return gate.response
  const { id } = await params
  if (!isUuid(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const body = await parseBody(request, dispatchSchema)
  if (!body.ok) return body.response
  if (!(await dispatchReady(createAdminClient()))) return NextResponse.json({ error: NOT_READY }, { status: 409 })
  const res = await documentToDispatch(createAdminClient(), { id: gate.user.id, name: gate.user.display_name }, id, body.data)
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status ?? 500 })
  return NextResponse.json({ ok: true, dispatch_id: res.dispatchId, number: res.number, summary: res.summary })
}
