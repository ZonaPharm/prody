import { requireAdmin } from '@/lib/auth'
import { createServerSupabaseClient } from '@/lib/supabase/server'
import { InventoryModes } from './inventory-modes'

export const dynamic = 'force-dynamic'

export default async function InventoryPage() {
  await requireAdmin()

  const supabase = await createServerSupabaseClient()
  const { data: stores } = await supabase
    .from('stores')
    .select('id, name')
    .eq('is_active', true)
    .order('name')

  return <InventoryModes stores={(stores || []) as { id: string; name: string }[]} />
}
