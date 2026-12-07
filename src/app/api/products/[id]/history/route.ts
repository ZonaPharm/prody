import { NextRequest, NextResponse } from 'next/server'
import { adminApiUser } from '@/lib/admin-api'
import { createAdminClient } from '@/lib/supabase/admin'
import { loadProductHistory } from '@/lib/products/history-load'

/**
 * „История“ of one product (src/lib/products/history.ts): every movement and
 * every sale, with who, where and the count after it. Admins only: it shows
 * purchase prices and every seller's sales.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await adminApiUser()
  if (!gate.ok) return gate.response

  const { id } = await params
  try {
    return NextResponse.json(await loadProductHistory(createAdminClient(), id))
  } catch (e) {
    console.error('product history failed:', JSON.stringify(e))
    return NextResponse.json({ error: 'Историята не се зареди. Опитайте пак.' }, { status: 500 })
  }
}
