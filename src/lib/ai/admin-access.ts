import { createServerSupabaseClient } from '@/lib/supabase/server'

export type AdminCheck =
  | { ok: true; userId: string; ownInstructions: string | null }
  | { ok: false; status: number; error: string }

/**
 * Is the caller an admin? For the AI routes of the product form and Настройки → AI:
 * without it anyone with a cookie could spend the DeepSeek key (the proxy lets through
 * any request that carries an sb- cookie). Also returns the person's old own AI rules.
 */
export async function aiAdmin(): Promise<AdminCheck> {
  const supabase = await createServerSupabaseClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, status: 401, error: 'Не сте влезли.' }
  const { data: profile } = await (supabase.from('users') as any)
    .select('role, ai_description_instructions').eq('id', user.id).single()
  if (profile?.role !== 'admin') return { ok: false, status: 403, error: 'Само за администратори.' }
  return { ok: true, userId: user.id, ownInstructions: profile.ai_description_instructions ?? null }
}
