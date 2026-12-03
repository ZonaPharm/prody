import { createAdminClient } from '@/lib/supabase/admin'
import { isCeo } from '@/lib/roles'

/**
 * Who sees computed figures: sums of turnover per store and in total, the
 * charts on Табло, „Отчети“ and the exports by store or by product.
 *
 * Владимир, 2026-12-02: admins keep full power (they see every sale and can
 * change everything) but do not see the computed picture; only the CEO does.
 * He was not sure how much it is needed, so it is one switch the CEO flips on
 * „Развитие“ (ceo_settings.admins_see_figures), no code change to bring it
 * back. Off, missing row or missing table: admins do not see them.
 */
export type Viewer = { role?: string | null; roles?: string[] | null } | null | undefined

export async function adminsSeeFigures(): Promise<boolean> {
  try {
    const { data, error } = await (createAdminClient() as any)
      .from('ceo_settings').select('admins_see_figures').eq('id', 1).maybeSingle()
    if (error) return false
    return data?.admins_see_figures === true
  } catch {
    return false
  }
}

/** The CEO always; an admin only while the CEO lets admins see the figures. */
export function figuresAllowed(viewer: Viewer, adminsSee: boolean): boolean {
  if (isCeo(viewer)) return true
  return viewer?.role === 'admin' && adminsSee
}

export async function canSeeFigures(viewer: Viewer): Promise<boolean> {
  if (isCeo(viewer)) return true
  if (viewer?.role !== 'admin') return false
  return adminsSeeFigures()
}
