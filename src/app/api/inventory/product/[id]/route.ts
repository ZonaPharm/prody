import { NextRequest, NextResponse } from 'next/server'
import { adminApiUser } from '@/lib/admin-api'
import { getProductInventory } from '@/lib/inventory'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Admins only: it reads with the service key and carries purchase prices.
  const gate = await adminApiUser()
  if (!gate.ok) return gate.response

  const { id } = await params

  try {
    const data = await getProductInventory(id)
    return NextResponse.json(data)
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
