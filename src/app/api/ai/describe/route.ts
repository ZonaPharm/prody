import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { aiAdmin } from '@/lib/ai/admin-access'
import { readStyle } from '@/lib/ai/style-store'
import {
  SECTION_FIELDS, describeMessages, effectiveRules, findSections, parseProposal, shortenMessage, tooLongForLabel,
  withPageSections, type ProductTexts,
} from '@/lib/ai/describe'
import { callDeepSeek, deepseekConfigured, deepseekErrorText, type ChatMessage } from '@/lib/assistant/deepseek'
import { checkCap } from '@/lib/assistant/pricing'
import { monthSpend, monthlyCap, recordUsage } from '@/lib/assistant/store'
import { WebError, fetchPage, type PageInfo } from '@/lib/assistant/web'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** The same model the old „Пренапиши с AI“ used; JSON answers are reliable with it. */
const MODEL = process.env.DEEPSEEK_DESCRIBE_MODEL || 'deepseek-chat'

const str = (v: unknown, max = 8000) => (typeof v === 'string' ? v.slice(0, max) : '')

/**
 * „Напиши с AI“ in the product form: opens the product's source link (checked: public
 * addresses only, size and time capped), and has DeepSeek write the description, and the
 * web texts if the page has them, as the rules and examples in Настройки → AI say. Only
 * returns a proposal; the form puts in what the person accepts. The cost counts toward
 * the AI's monthly cap like the assistant's.
 */
export async function POST(request: Request) {
  const access = await aiAdmin()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  if (!deepseekConfigured()) return NextResponse.json({ error: 'AI не е настроен (липсва DEEPSEEK_API_KEY).' }, { status: 503 })

  const body = await request.json().catch(() => null)
  const name = str(body?.name, 300)
  const sourceUrl = str(body?.sourceUrl, 2000).trim()
  const current: ProductTexts = {
    description: str(body?.description),
    wpDescription: str(body?.wpDescription),
    usage: str(body?.usage),
    ingredients: str(body?.ingredients),
    warnings: str(body?.warnings),
  }
  const n = Number(body?.labelMax)
  const labelMax = Number.isFinite(n) && n > 0 ? Math.floor(n) : null
  if (!sourceUrl && !current.description.trim()) {
    return NextResponse.json({ error: 'Сложете линк на източника или напишете описание, от което AI да тръгне.' }, { status: 400 })
  }

  const db = createAdminClient()
  const [spend, cap, style] = await Promise.all([monthSpend(db), monthlyCap(db), readStyle(db)])
  const capState = checkCap(spend.total, cap)
  if (!capState.ok) return NextResponse.json({ error: capState.message }, { status: 429 })

  let page: PageInfo | null = null
  let pageNote: string | null = null
  if (sourceUrl) {
    try {
      page = await fetchPage(sourceUrl, { timeoutMs: 15_000 })
      if (!page.text && !page.product?.description && !page.description) {
        page = null
        pageNote = 'Страницата на източника е празна за AI (вероятно се зарежда с JavaScript).'
      }
    } catch (err) {
      pageNote = err instanceof WebError ? `Линкът не се отвори: ${err.message}` : 'Линкът не се отвори.'
      console.error('describe: page failed:', sourceUrl, err)
    }
  }
  if (!page && !current.description.trim()) {
    return NextResponse.json({ error: `${pageNote ?? 'Няма от какво да пиша.'} Напишете няколко думи в описанието и опитайте пак.` }, { status: 422 })
  }

  // Usage, ingredients and warnings found on the page by their headings: given to the
  // model apart, and put in where it leaves them out.
  const sections = page ? findSections(page.text) : {}
  const messages: ChatMessage[] = describeMessages({
    name, current, page, labelMax, sections,
    rules: effectiveRules(style.rules, access.ownInstructions),
    examples: style.examples,
  })

  try {
    const ask = async () => {
      const res = await callDeepSeek({ model: MODEL, messages, max_tokens: 3000, temperature: 0.4, response_format: { type: 'json_object' } })
      await recordUsage(db, { userId: access.userId, conversationId: null, model: res.model || MODEL, usage: res.usage ?? {} })
      return res.choices?.[0]?.message
    }
    let answer = await ask()
    let proposal = parseProposal(answer?.content ?? '')
    // Too long for the label: ask once to shorten it.
    if (tooLongForLabel(proposal, labelMax) && answer) {
      messages.push({ role: 'assistant', content: answer.content }, shortenMessage(proposal.description!.length, labelMax!))
      answer = await ask()
      try {
        const shorter = parseProposal(answer?.content ?? '')
        if (shorter.description) proposal = { ...proposal, ...shorter }
      } catch { /* keep the first answer */ }
    }
    proposal = withPageSections(proposal, sections)
    // What the page did not have, so the form can say so instead of leaving it to guess.
    const missing = page ? SECTION_FIELDS.filter(f => !proposal[f]) : []
    return NextResponse.json({ proposal, pageNote, usedPage: !!page, missing })
  } catch (err) {
    if (err instanceof Error && /нужния вид|не намери/.test(err.message)) return NextResponse.json({ error: err.message }, { status: 502 })
    console.error('describe failed:', err)
    return NextResponse.json({ error: deepseekErrorText(err) }, { status: 502 })
  }
}
