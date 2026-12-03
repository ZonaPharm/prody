import { NextResponse } from 'next/server'
import { CourierError } from './types'

/**
 * A courier step that failed: what the courier or our check said goes to the screen
 * (400), so the person can fix it or type the waybill by hand. Anything else is ours (500).
 */
export function courierFailure(where: string, e: unknown, fallback: string): NextResponse {
  if (e instanceof CourierError) return NextResponse.json({ error: e.message }, { status: 400 })
  console.error(`${where} failed:`, e instanceof Error ? e.message : JSON.stringify(e))
  return NextResponse.json({ error: fallback }, { status: 500 })
}
