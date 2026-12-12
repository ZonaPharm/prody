import { NextRequest, NextResponse } from 'next/server'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { logAction } from '@/lib/audit'

const VALID_REASONS = ['wrong_entry', 'damaged', 'expired', 'inventory_count', 'other']

const REASON_LABELS: Record<string, string> = {
  wrong_entry: 'Грешно въвеждане',
  damaged: 'Повреден продукт',
  expired: 'Изтекъл срок',
  inventory_count: 'Установено при инвентаризация',
  duplicate: 'Двойно заведен продукт',
  moved_to_product: 'Преместено към/от друг продукт',
  other: 'Друго',
}

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { data: profile } = await (supabase.from('users') as any)
    .select('role').eq('id', user.id).single()
  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  const { product_id, store_id, actual_quantity, expected_quantity, reason, notes } = await request.json()

  if (!product_id || !store_id || actual_quantity == null) {
    return NextResponse.json({ error: 'Липсват задължителни полета' }, { status: 400 })
  }
  if (typeof actual_quantity !== 'number' || actual_quantity < 0 || !Number.isInteger(actual_quantity)) {
    return NextResponse.json({ error: 'Невалидна бройка' }, { status: 400 })
  }
  if (!VALID_REASONS.includes(reason)) {
    return NextResponse.json({ error: 'Невалидна причина' }, { status: 400 })
  }

  try {
    const admin = createAdminClient()

    const { data: product } = await (admin.from('products') as any)
      .select('name')
      .eq('id', product_id)
      .single()
    if (!product) return NextResponse.json({ error: 'Продуктът не съществува' }, { status: 404 })

    const { data: store } = await (admin.from('stores') as any)
      .select('name')
      .eq('id', store_id)
      .single()
    if (!store) return NextResponse.json({ error: 'Магазинът не съществува' }, { status: 404 })

    // One transaction under a lock (correct_stock, migration
    // 20261217_stock_revision): the batches, the 'correction' movement, the
    // stock_corrections row and the counter. The JS read-compute-write that was
    // here lost any sale made between the read and the write. expected_quantity
    // is what the screen showed; if a sale changed it since, the database
    // refuses (40001) and the screen shows the new number.
    const expected = Number.isInteger(expected_quantity) ? expected_quantity : null
    const { data: row, error: rpcError } = await (admin as any).rpc('correct_stock', {
      p_product: product_id,
      p_store: store_id,
      p_actual: actual_quantity,
      p_reason: reason,
      p_notes: notes || null,
      p_user: user.id,
      p_expected: expected,
    })
    if (rpcError) {
      if (rpcError.code === '40001' || rpcError.code === '22023') {
        return NextResponse.json({ error: rpcError.message, changed: rpcError.code === '40001' }, { status: rpcError.code === '40001' ? 409 : 400 })
      }
      throw new Error(rpcError.message)
    }
    const correction = row as {
      id: string; old_quantity: number; new_quantity: number; difference: number
      reason: string; notes: string | null; created_at: string
    }
    const systemTotal = correction.old_quantity
    const diff = correction.difference

    // Audit log
    await logAction({
      action: 'stock_correction',
      userId: user.id,
      entityType: 'stock_correction',
      entityId: correction.id,
      details: `${product.name} @ ${store.name}: ${systemTotal} → ${actual_quantity} (${diff > 0 ? '+' : ''}${diff}) — ${reason}`,
    })

    return NextResponse.json({
      correction: {
        id: correction.id,
        old_quantity: correction.old_quantity,
        new_quantity: correction.new_quantity,
        difference: correction.difference,
        reason: correction.reason,
        notes: correction.notes,
        created_at: correction.created_at,
        product_name: product.name,
        store_name: store.name,
        reason_label: REASON_LABELS[reason] || reason,
      },
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Грешка при корекция' }, { status: 500 })
  }
}
