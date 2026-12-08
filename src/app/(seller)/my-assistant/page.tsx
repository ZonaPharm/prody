import { requireAuth } from '@/lib/auth'
import { mayOpenAssistant } from '@/lib/assistant/access'
import { AssistantChat } from '@/components/assistant/assistant-chat'
import { Note, PageHeader } from '@/components/ui/text'

export const dynamic = 'force-dynamic'

/**
 * AI асистент for sellers and drivers: only the ticked ones, while the switch
 * „AI асистент за служителите“ is on. What it can look at is up to their roles
 * (src/lib/assistant/scope.ts); the API checks again on every question.
 */
export default async function MyAssistantPage() {
  const user = await requireAuth()
  if (!(await mayOpenAssistant(user))) {
    return (
      <div className="max-w-2xl space-y-4">
        <PageHeader title="AI асистент" />
        <Note>Нямате достъп до AI асистента. Попитайте администратор.</Note>
      </div>
    )
  }
  return <AssistantChat />
}
