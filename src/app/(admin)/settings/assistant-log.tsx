'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Meta, Note, SectionTitle } from '@/components/ui/text'
import { sofiaDateTime as formatDateTime } from '@/lib/date-utils'
import { cn } from '@/lib/utils'

type Conversation = { id: string; title: string; user: string; updated_at: string; questions: number; out_of_scope: number }
type Item =
  | { type: 'question'; text: string; at: string }
  | { type: 'tool'; name: string; input: string; refused: boolean }
  | { type: 'result'; text: string }
  | { type: 'answer'; text: string; at: string }

/**
 * Настройки → AI → „Разговори“: everybody's questions, what the assistant
 * looked up and what it answered, for the last 30 days (Владимир, 2026-12-06:
 * traceability). Opens one conversation at a time.
 */
export function AssistantLog() {
  const [list, setList] = useState<Conversation[] | null>(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [items, setItems] = useState<Item[] | null>(null)
  const [who, setWho] = useState('')

  const load = useCallback(async () => {
    const res = await fetch('/api/assistant/log', { cache: 'no-store' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'Не успях да заредя разговорите.'); return }
    setList(data.conversations || [])
  }, [])
  useEffect(() => { load() }, [load])

  async function open(id: string) {
    if (openId === id) { setOpenId(null); return }
    setOpenId(id); setItems(null)
    const res = await fetch(`/api/assistant/log/${id}`, { cache: 'no-store' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'Не успях да отворя разговора.'); return }
    setItems(data.items || [])
  }

  const people = [...new Set((list ?? []).map(c => c.user))].sort((a, b) => a.localeCompare(b, 'bg'))
  const shown = (list ?? []).filter(c => !who || c.user === who)

  return (
    <div className="space-y-3 border-t pt-6">
      <SectionTitle>Разговори</SectionTitle>
      <Meta>Кой какво е питал през последните 30 дни, какво асистентът е проверил и какво е отговорил. Опитите извън ролята са и в Дневника.</Meta>
      {error && <Note tone="danger">{error}</Note>}
      {!list && !error && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {list && list.length === 0 && <Meta>Още няма разговори.</Meta>}
      {list && list.length > 0 && (
        <>
          <select value={who} onChange={e => setWho(e.target.value)} className="h-9 rounded-md border bg-white px-2 text-sm" aria-label="Човек">
            <option value="">Всички хора</option>
            {people.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <ul className="divide-y rounded-md border bg-white">
            {shown.map(c => (
              <li key={c.id}>
                <button type="button" onClick={() => open(c.id)} className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-slate-50">
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate font-medium">{c.title}</span>
                    <span className="block text-xs text-slate-500">
                      {c.user} · {formatDateTime(c.updated_at)} · {c.questions} {c.questions === 1 ? 'въпрос' : 'въпроса'}
                    </span>
                  </span>
                  {c.out_of_scope > 0 && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900" title="Опити извън ролята за 30 дни (на човека)">
                      <ShieldAlert className="h-3.5 w-3.5" />{c.out_of_scope}
                    </span>
                  )}
                  {openId === c.id ? <ChevronUp className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" /> : <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />}
                </button>
                {openId === c.id && (
                  <div className="space-y-2 border-t bg-slate-50 px-3 py-3 text-sm">
                    {!items && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
                    {items?.map((it, i) => <LogItem key={i} item={it} />)}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Button variant="outline" size="sm" onClick={load}>Обнови</Button>
        </>
      )}
    </div>
  )
}

function LogItem({ item }: { item: Item }) {
  if (item.type === 'question') {
    return <div className="rounded-md bg-violet-50 px-2 py-1.5"><Meta as="span">Въпрос · {formatDateTime(item.at)}</Meta><p className="whitespace-pre-wrap break-words">{item.text}</p></div>
  }
  if (item.type === 'answer') {
    return <div className="rounded-md border bg-white px-2 py-1.5"><Meta as="span">Отговор</Meta><p className="whitespace-pre-wrap break-words">{item.text}</p></div>
  }
  if (item.type === 'tool') {
    return (
      <p className={cn('break-words font-mono text-xs', item.refused ? 'text-red-700' : 'text-slate-600')}>
        {item.refused ? '⛔ отказан: ' : '🔎 '}{item.name}({item.input})
      </p>
    )
  }
  return <p className="break-words pl-4 font-mono text-[11px] text-slate-400">↳ {item.text}</p>
}
