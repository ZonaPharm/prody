import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { aiAdmin } from '@/lib/ai/admin-access'
import { cleanSalesTip, salesTipMessages } from '@/lib/ai/sales-tip'
import { callDeepSeek, deepseekConfigured, deepseekErrorText } from '@/lib/assistant/deepseek'
import { checkCap } from '@/lib/assistant/pricing'
import { monthSpend, monthlyCap, recordUsage } from '@/lib/assistant/store'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

const MODEL = process.env.DEEPSEEK_DESCRIBE_MODEL || 'deepseek-chat'
const str = (v: unknown, max = 4000) => (typeof v === 'string' ? v.slice(0, max) : '')

/**
 * „Напиши с AI“ next to „Как да го предложите“ in the product form: a short line for
 * the sellers, from the product's texts. Only a proposal; the form shows it and a
 * person puts it in and saves. Admins only; counts toward the AI's monthly cap.
 */
export async function POST(request: Request) {
  const access = await aiAdmin()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  if (!deepseekConfigured()) return NextResponse.json({ error: 'AI не е настроен (липсва DEEPSEEK_API_KEY).' }, { status: 503 })

  const body = await request.json().catch(() => null)
  const input = {
    name: str(body?.name, 300).trim(),
    description: str(body?.description),
    usage: str(body?.usage),
    ingredients: str(body?.ingredients),
    warnings: str(body?.warnings),
  }
  if (!input.name) return NextResponse.json({ error: 'Липсва име на продукта.' }, { status: 400 })
  if (!input.description.trim() && !input.usage.trim()) {
    return NextResponse.json({ error: 'Първо попълнете описанието или начина на употреба: AI пише съвета от тях.' }, { status: 400 })
  }

  const db = createAdminClient()
  const [spend, cap] = await Promise.all([monthSpend(db), monthlyCap(db)])
  const capState = checkCap(spend.total, cap)
  if (!capState.ok) return NextResponse.json({ error: capState.message }, { status: 429 })

  try {
    const res = await callDeepSeek({ model: MODEL, messages: salesTipMessages(input), max_tokens: 400, temperature: 0.5 })
    await recordUsage(db, { userId: access.userId, conversationId: null, model: res.model || MODEL, usage: res.usage ?? {} })
    const tip = cleanSalesTip(res.choices?.[0]?.message?.content)
    if (!tip) return NextResponse.json({ error: 'AI не върна текст. Опитайте пак.' }, { status: 502 })
    return NextResponse.json({ tip })
  } catch (err) {
    console.error('sales-tip failed:', err)
    return NextResponse.json({ error: deepseekErrorText(err) }, { status: 502 })
  }
}
