/**
 * The shared rules and examples for „Напиши с AI“ (ai_assistant_settings, migration
 * 20261202_ai_description_style). Service role only: the browser never reads the table.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type Db = SupabaseClient<any, any, any>

export type DescriptionStyle = { rules: string; examples: string }

/** Before the SQL is run the columns are missing: then there are no shared rules yet. */
export function isMissingColumn(error: { code?: string } | null | undefined): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

export async function readStyle(db: Db): Promise<DescriptionStyle & { ready: boolean }> {
  const { data, error } = await (db.from('ai_assistant_settings') as any)
    .select('description_rules, description_examples').eq('id', 1).maybeSingle()
  if (error) {
    if (isMissingColumn(error)) return { rules: '', examples: '', ready: false }
    throw error
  }
  return { rules: data?.description_rules ?? '', examples: data?.description_examples ?? '', ready: true }
}

export async function saveStyle(db: Db, style: DescriptionStyle, userId: string): Promise<void> {
  const { error } = await (db.from('ai_assistant_settings') as any).upsert({
    id: 1,
    description_rules: style.rules,
    description_examples: style.examples,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'id' })
  if (error) throw error
}
