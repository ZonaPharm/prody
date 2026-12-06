/**
 * Traceability for the assistant of non-admins (Владимир, 2026-12-06: what
 * happens must be traceable, and nothing may leak).
 *
 * When a person asks for something outside their role (a colleague's sales,
 * the chain's figures, prices…), the model declines and calls out_of_scope. The
 * same happens by itself when the model reaches for a tool this person does not
 * have. Each such attempt goes to the activity log ("Дневник") as
 * ai_out_of_scope, and the third one of a day for the same person also goes to
 * Discord (tick "AI асистент" in Настройки → Известия).
 *
 * The data never depended on this: the tools a person does not have cannot be
 * called. This is only so that admins see who tried what.
 */
import { z } from 'zod'
import { logAction } from '@/lib/audit'
import { loadDiscordSettings, discordWants, postToDiscord } from '@/lib/discord/send'
import { clip } from './util'
import type { AssistantTool, ToolContext } from './tools'

/** From this many attempts a day the person's attempts go to Discord too. */
export const ALERT_FROM = 3

export async function recordOutOfScope(ctx: ToolContext, topic: string, how: 'declined' | 'tool'): Promise<number> {
  const who = ctx.who
  if (!who) return 0
  await logAction({
    action: 'ai_out_of_scope',
    userId: who.userId,
    userName: who.name,
    entityType: 'ai_assistant',
    details: clip(`${how === 'tool' ? 'Опит за инструмент извън ролята' : 'Въпрос извън ролята'}: ${topic}`, 400) ?? '',
    metadata: { how, roles: who.roles },
  })
  const count = await countToday(ctx, who.userId)
  if (count === ALERT_FROM) await alert(who.name, topic, count)
  return count
}

async function countToday(ctx: ToolContext, userId: string): Promise<number> {
  try {
    const since = new Date(Date.now() - 24 * 3_600_000).toISOString()
    const { count } = await (ctx.db.from('audit_logs') as any)
      .select('id', { count: 'exact', head: true })
      .eq('action', 'ai_out_of_scope').eq('user_id', userId).gte('created_at', since)
    return count ?? 0
  } catch {
    return 0
  }
}

async function alert(name: string, topic: string, count: number) {
  const s = await loadDiscordSettings()
  if (!discordWants(s, 'ai')) return
  await postToDiscord(s.webhook_url, {
    kind: 'ai',
    tone: 'warning',
    title: 'AI асистент: въпроси извън ролята',
    lines: [
      `${name} пита за неща извън ролята си: ${count} пъти за 24 часа.`,
      `Последно: ${clip(topic, 200)}`,
      'Нищо не е показано. Подробно: Настройки → AI → Разговори и Дневник.',
    ],
    link: process.env.NEXT_PUBLIC_SITE_URL ? `${process.env.NEXT_PUBLIC_SITE_URL}/settings` : null,
  })
}

/** For non-admins: the model reports what it declined. */
export const outOfScope: AssistantTool = {
  name: 'out_of_scope',
  description:
    'Извикай го ВИНАГИ, когато отказваш, защото човекът пита за нещо извън ролята си (чужди продажби, отпуск или данни ' +
    'на колега, общи цифри на обект или веригата, доставни цени, печалба, настройки). Записва се в дневника. ' +
    'Не го викай за въпроси „как се прави“, на които просто няма отговор в ръководството.',
  status: 'Проверявам…',
  schema: z.object({ topic: z.string().trim().min(2).max(300).describe('Какво поиска, с няколко думи') }),
  async run(ctx, { topic }) {
    await recordOutOfScope(ctx, topic, 'declined')
    return { ok: true, told: 'Записано. Кажи учтиво, че това не е достъпно за него в Prody, и кой може да помогне.' }
  },
}
