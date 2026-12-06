import { transcriptionConfigured } from '@/lib/assistant/transcribe'
import { isFull } from '@/lib/assistant/scope'
import { readableFor, toolsFor } from '@/lib/assistant/registry'
import { promptFor } from '@/lib/assistant/prompt'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { sofiaToday } from '@/lib/date-utils'
import { assistantAccess, assistantConfigured } from '@/lib/assistant/access'
import { askAssistant, type AgentEvent } from '@/lib/assistant/agent'
import { namesLoader, type ActContext } from '@/lib/assistant/tools'
import { AttachmentError, documentBlock, readAttachment, type Attachment } from '@/lib/assistant/attachments'
import type { UserPart } from '@/lib/assistant/deepseek'
import { UploadError, ownsUpload, takeUpload } from '@/lib/assistant/uploads'
import { deliveriesEnabledFor } from '@/lib/deliveries/feature'
import { callDeepSeek, deepseekErrorText } from '@/lib/assistant/deepseek'
import { checkCap, formatUsd } from '@/lib/assistant/pricing'
import {
  MAX_QUESTIONS_PER_CONVERSATION, createConversation, listConversations, loadHistory,
  monthSpend, monthlyCap, ownConversation, recordUsage, saveMessages,
} from '@/lib/assistant/store'

// A question can take several rounds of checks.
export const maxDuration = 300
export const dynamic = 'force-dynamic'

/** The person's conversations and whether the assistant can answer now. */
export async function GET() {
  const access = await assistantAccess()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const db = createAdminClient()
  const [conversations, spend, cap] = await Promise.all([
    listConversations(db, access.user.id), monthSpend(db), monthlyCap(db),
  ])
  const capState = checkCap(spend.total, cap)
  return NextResponse.json({
    conversations,
    configured: assistantConfigured(),
    // Admins get files, photos and drafts; the others questions and their own look-ups.
    full: isFull(access.user.who),
    // Speech to text on the server (ElevenLabs); otherwise the browser's own recognition.
    voice: transcriptionConfigured(),
    blocked: capState.ok ? null : capState.message,
    // The chain's AI spending is for admins only.
    spent: isFull(access.user.who) ? formatUsd(spend.total) : null,
    cap: isFull(access.user.who) ? formatUsd(cap) : null,
  })
}

const Body = z.object({
  conversation_id: z.string().uuid().nullish(),
  /** A bigger file the browser put in Storage first (see uploads.ts). */
  upload: z.object({ path: z.string().max(200), name: z.string().trim().min(1).max(200), type: z.string().max(200).default('') }).nullish(),
  question: z.string().trim().min(1, 'Напишете въпрос').max(4000, 'Въпросът е твърде дълъг'),
})

/** JSON, or a form with the question and one attached file (photo, PDF, Excel). */
async function readRequest(request: NextRequest): Promise<{ body: unknown; file: File | null }> {
  if ((request.headers.get('content-type') || '').includes('multipart/form-data')) {
    const form = await request.formData().catch(() => null)
    if (!form) return { body: null, file: null }
    const file = form.get('file')
    return {
      body: { conversation_id: form.get('conversation_id') || null, question: form.get('question') || '' },
      file: file instanceof File && file.size > 0 ? file : null,
    }
  }
  return { body: await request.json().catch(() => null), file: null }
}

/** The question as the model gets it now (with the picture), and as it is kept. */
function questionContent(question: string, a: Attachment): { now: string | UserPart[]; stored: string } {
  const text = question + documentBlock(a)
  if (a.kind === 'image') {
    return {
      now: [{ type: 'text', text }, { type: 'image_url', image_url: { url: a.dataUrl } }],
      stored: text + '\n[Снимката не се пази: каквото е разчетено от нея, е в отговорите по-долу.]',
    }
  }
  return { now: text, stored: text }
}

/**
 * Asks one question. The answer comes back as a stream of JSON lines:
 * {"type":"conversation"} first, then {"type":"status"} while tools run, then
 * {"type":"card"} for each proposal or file, {"type":"answer"} and {"type":"done"},
 * or {"type":"error"}.
 */
export async function POST(request: NextRequest) {
  const access = await assistantAccess()
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  if (!assistantConfigured()) {
    return NextResponse.json({ error: 'AI асистентът още не е настроен (липсва ключ DEEPSEEK_API_KEY във Vercel).' }, { status: 503 })
  }
  const req = await readRequest(request)
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Грешна заявка' }, { status: 400 })
  const { question } = parsed.data
  const user = access.user
  const full = isFull(user.who)
  const db = createAdminClient()
  // Files are for admins: the others have nothing to read them into, and less goes abroad.
  if (!full && (req.file || parsed.data.upload)) {
    return NextResponse.json({ error: 'Прикачването на файлове е само за администратори.' }, { status: 400 })
  }

  // An attached document is read before anything is stored, so a bad file costs nothing.
  // A big file is taken out of Storage and deleted there before it is read.
  let attachment: Attachment | null = null
  const upload = parsed.data.upload
  if (upload && !ownsUpload(user.id, upload.path)) return NextResponse.json({ error: 'Няма такъв качен файл.' }, { status: 400 })
  if (req.file || upload) {
    try {
      attachment = req.file
        ? await readAttachment(req.file.name, req.file.type, new Uint8Array(await req.file.arrayBuffer()))
        : await readAttachment(upload!.name, upload!.type, await takeUpload(db.storage as any, upload!.path))
    } catch (err) {
      if (err instanceof AttachmentError || err instanceof UploadError) return NextResponse.json({ error: err.message }, { status: 400 })
      throw err
    }
  }
  const shown = attachment ? `${question}\n📎 ${attachment.name}` : question

  const [spend, cap] = await Promise.all([monthSpend(db), monthlyCap(db)])
  const capState = checkCap(spend.total, cap)
  if (!capState.ok) return NextResponse.json({ error: capState.message }, { status: 429 })

  let conversation: { id: string; title: string }
  let history: Awaited<ReturnType<typeof loadHistory>> = { history: [], nextSeq: 1, questions: 0 }
  if (parsed.data.conversation_id) {
    const own = await ownConversation(db, user.id, parsed.data.conversation_id)
    if (!own) return NextResponse.json({ error: 'Няма такъв разговор.' }, { status: 404 })
    conversation = { id: own.id, title: own.title }
    history = await loadHistory(db, own.id)
    if (history.questions >= MAX_QUESTIONS_PER_CONVERSATION) {
      return NextResponse.json({ error: `Този разговор стигна ${MAX_QUESTIONS_PER_CONVERSATION} въпроса. Започнете нов разговор.` }, { status: 400 })
    }
  } else {
    conversation = await createConversation(db, user.id, question)
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
      send({ type: 'conversation', id: conversation.id, title: conversation.title })
      try {
        // Cards: admins always; the others only with „Действия за служителите“ on (staff-actions.ts).
        const staffActs = !full && user.switches.actions
        const tools = toolsFor(user.who, { actions: staffActs })
        const act: ActContext | undefined = !full && !staffActs ? undefined : {
          userId: user.id,
          userName: user.name,
          conversationId: conversation.id,
          questionSeq: history.nextSeq,
          deliveries: full && deliveriesEnabledFor(user.email),
          emit: card => send({ type: 'card', card }),
          // The attached photo stays in memory for this question only, for a product photo card.
          image: attachment?.kind === 'image'
            ? { name: attachment.name, bytes: Buffer.from(attachment.dataUrl.slice(attachment.dataUrl.indexOf(',') + 1), 'base64') }
            : undefined,
          storage: db.storage,
        }
        const result = await askAssistant({
          history: history.history,
          question: shown,
          content: attachment ? questionContent(question, attachment) : undefined,
          ctx: { db, names: namesLoader(db), act, who: user.who, readable: full ? undefined : readableFor(tools) },
          today: sofiaToday(),
          userName: user.name,
          // What this person may look at (registry.toolsFor) and their instructions with their role's guide.
          tools,
          system: promptFor(sofiaToday(), user.who, { actions: staffActs }),
          call: callDeepSeek,
          onEvent: (e: AgentEvent) => send(e),
          onUsage: (model, usage) => recordUsage(db, { userId: user.id, conversationId: conversation.id, model, usage }),
        })
        await saveMessages(db, conversation.id, history.nextSeq, result.messages)
        send({ type: 'done' })
      } catch (err) {
        console.error('assistant failed:', err)
        send({ type: 'error', text: deepseekErrorText(err) })
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}
