import { requireAuth } from '@/lib/auth'
import { mayOpenAssistant } from '@/lib/assistant/access'
import { AssistantChat } from '@/components/assistant/assistant-chat'
import { Note, PageHeader } from '@/components/ui/text'

export const dynamic = 'force-dynamic'

/**
 * AI асистент: admins ticked in Настройки → AI, and Офис (this layout) when
 * ticked and the staff switch is on. The API checks again on every question.
 */
export default async function AssistantPage() {
  const user = await requireAuth()
  if (!(await mayOpenAssistant(user))) {
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeader title="AI асистент" />
        <Note>Нямате достъп до AI асистента. Администратор може да Ви го даде в Настройки → AI.</Note>
      </div>
    )
  }
  return <AssistantChat />
}
