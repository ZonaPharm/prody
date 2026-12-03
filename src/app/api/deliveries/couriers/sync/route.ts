import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { deliveriesGate } from '@/lib/deliveries/api'
import { syncCourierStatuses } from '@/lib/couriers/service'

/**
 * Asks the couriers where our shipments are. Called when Курсове or a trip is opened
 * (at most every 30 minutes per browser) and every night by the cron.
 */
export async function POST() {
  const gate = await deliveriesGate()
  if (!gate.ok) return gate.response
  try {
    return NextResponse.json(await syncCourierStatuses(createAdminClient(), { userId: gate.user.id, limit: 100 }))
  } catch (e) {
    console.error('courier sync failed:', e instanceof Error ? e.message : e)
    return NextResponse.json({ checked: 0, arrived: 0, errors: ['Проследяването не мина'] })
  }
}
