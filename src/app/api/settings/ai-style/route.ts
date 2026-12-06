import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { aiAdmin } from '@/lib/ai/admin-access'
import { EXAMPLES_MAX, RULES_MAX, cleanSetting } from '@/lib/ai/describe'
import { readStyle, saveStyle } from '@/lib/ai/style-store'
import { logAction } from '@/lib/audit'

export const dynamic = 'force-dynamic'

/**
 * Настройки → AI: the rules and the example descriptions „Напиши с AI“ follows, one set
 * for every admin. GET also returns the person's old own rules, to start from them.
 */
export async function GET() {
  const access = await aiAdmin()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const style = await readStyle(createAdminClient())
    return NextResponse.json({ ...style, ownInstructions: access.ownInstructions ?? '' })
  } catch (err) {
    console.error('ai-style read failed:', err)
    return NextResponse.json({ error: 'Настройките не се прочетоха. Опитайте пак.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const access = await aiAdmin()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const body = await request.json().catch(() => null)
  const rules = cleanSetting(body?.rules, RULES_MAX)
  const examples = cleanSetting(body?.examples, EXAMPLES_MAX)
  const db = createAdminClient()
  try {
    const { ready } = await readStyle(db)
    if (!ready) return NextResponse.json({ error: 'Базата още не е готова за общите правила (SQL-ът не е пуснат).' }, { status: 409 })
    await saveStyle(db, { rules, examples }, access.userId)
    await logAction({ action: 'settings_update', userId: access.userId, details: 'AI: общи правила за описанията' })
    return NextResponse.json({ rules, examples })
  } catch (err) {
    console.error('ai-style save failed:', err)
    return NextResponse.json({ error: 'Не се записа. Опитайте пак.' }, { status: 500 })
  }
}
