import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate } from '@/lib/deliveries/api'
import { isCarrier } from '@/lib/deliveries/carriers'
import { officesFor } from '@/lib/couriers/service'

/** A courier's offices in Офис's town, the ones we used most first; without keys only the used ones. */
export async function GET(request: Request) {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  const carrier = new URL(request.url).searchParams.get('carrier')
  if (!isCarrier(carrier)) return NextResponse.json({ error: 'Непознат куриер' }, { status: 400 })
  return NextResponse.json(await officesFor(createAdminClient(), carrier))
}
