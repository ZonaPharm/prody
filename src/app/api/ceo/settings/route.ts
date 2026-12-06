import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { adminsSeeFigures } from '@/lib/reports/figures-access'
import { ceoGate as ceoOrError } from '@/lib/ceo/gate'
import { logAction } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/** GET /api/ceo/settings — CEO only: { adminsSeeFigures }. */
export async function GET() {
  const gate = await ceoOrError()
  if (gate.error) return gate.error
  return NextResponse.json({ adminsSeeFigures: await adminsSeeFigures() })
}

/**
 * PUT /api/ceo/settings { adminsSeeFigures: boolean } — CEO only. Lets the
 * admins see the computed sales figures again, or hides them (lib/reports/figures-access).
 */
export async function PUT(request: Request) {
  const gate = await ceoOrError()
  if (gate.error) return gate.error
  const body = await request.json().catch(() => null)
  if (typeof body?.adminsSeeFigures !== 'boolean') {
    return NextResponse.json({ error: 'Липсва стойност' }, { status: 400 })
  }
  const { error } = await (createAdminClient() as any).from('ceo_settings').upsert({
    id: 1, admins_see_figures: body.adminsSeeFigures, updated_by: gate.userId, updated_at: new Date().toISOString(),
  })
  if (error) {
    const missing = error.code === '42P01' || error.code === 'PGRST205'
    return NextResponse.json({
      error: missing ? 'Ключът още не е в базата: пуснете миграцията 20261202_ceo_role_turnover.sql' : error.message,
    }, { status: 500 })
  }
  await logAction({ action: 'ceo_settings_changed', userId: gate.userId, details: body.adminsSeeFigures ? 'Админите виждат сумите' : 'Админите не виждат сумите' })
  return NextResponse.json({ adminsSeeFigures: body.adminsSeeFigures })
}
