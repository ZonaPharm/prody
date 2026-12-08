'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { AssistantLog } from './assistant-log'

type Person = { id: string; name: string; roles: string; admin: boolean; granted: boolean; spent_usd: number }
type State = {
  configured: boolean; monthly_cap_usd: number; spent_usd: number; people: Person[]
  /** null: the migration 20261230_ai_assistant_roles is not run yet. */
  staff_enabled: boolean | null; staff_actions: boolean | null
}

/** Настройки → AI → „AI асистент“: who may use it and the monthly cap. */
export function AssistantAccess() {
  const [state, setState] = useState<State | null>(null)
  const [cap, setCap] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState<string | null>(null)
  const [saved, setSaved] = useState('')

  const load = useCallback(async () => {
    const res = await fetch('/api/assistant/access', { cache: 'no-store' })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error || 'Не успях да заредя настройките.'); return }
    setError('')
    setState(data)
    setCap(String(data.monthly_cap_usd))
  }, [])

  useEffect(() => { load() }, [load])

  async function setSwitch(key: 'staff_enabled' | 'staff_actions', on: boolean) {
    setSaving(key); setSaved(''); setError('')
    const res = await fetch('/api/assistant/access', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: on }),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(null)
    if (!res.ok) { setError(data.error || 'Записът не успя.'); return }
    setSaved(key === 'staff_enabled'
      ? (on ? 'Асистентът за служителите е включен (за отметнатите).' : 'Асистентът за служителите е изключен. Администраторите продължават да го ползват.')
      : (on ? 'Действията за служителите са включени.' : 'Действията за служителите са изключени: само въпроси и справки.'))
    load()
  }

  async function toggle(a: Person, enabled: boolean) {
    setSaving(a.id); setSaved(''); setError('')
    const res = await fetch('/api/assistant/access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: a.id, enabled }),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(null)
    if (!res.ok) { setError(data.error || 'Записът не успя.'); return }
    setSaved(enabled ? `${a.name} вече има достъп.` : `${a.name} вече няма достъп.`)
    load()
  }

  async function saveCap() {
    const v = Number(cap.replace(',', '.'))
    if (!Number.isFinite(v) || v < 0) { setError('Таванът трябва да е число, 0 или повече.'); return }
    setSaving('cap'); setSaved(''); setError('')
    const res = await fetch('/api/assistant/access', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ monthly_cap_usd: v }),
    })
    const data = await res.json().catch(() => ({}))
    setSaving(null)
    if (!res.ok) { setError(data.error || 'Записът не успя.'); return }
    setSaved('Таванът е записан.')
    load()
  }

  return (
    <div className="mt-8 space-y-4 border-t pt-6">
      <SectionTitle>AI асистент</SectionTitle>
      <Hint>
        Отметнете кой да вижда „AI асистент“ в менюто. Администраторите виждат всичко и подготвят чернови. Останалите
        питат как се прави нещо и виждат само своите неща: свои продажби, получено в своя обект, свои заявки, свой отпуск.
      </Hint>
      {error && <Note tone="danger">{error}</Note>}
      {saved && <Note tone="success">{saved}</Note>}
      {state && !state.configured && (
        <Note tone="warn">Липсва ключът DEEPSEEK_API_KEY във Vercel. Без него асистентът не може да отговаря.</Note>
      )}
      {!state && !error && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
      {state && (
        <>
          {state.staff_enabled === null ? (
            <Note tone="warn">Ключовете за служителите ги няма в базата: пуснете миграцията 20261230_ai_assistant_roles.sql. Дотогава асистентът е само за администратори.</Note>
          ) : (
            <div className="divide-y rounded-md border bg-white">
              <label className="flex cursor-pointer items-start gap-3 px-3 py-3">
                <Checkbox checked={!!state.staff_enabled} disabled={saving !== null} onCheckedChange={v => setSwitch('staff_enabled', v === true)} className="mt-0.5" />
                <span className="flex-1 text-sm">
                  <span className="font-medium">AI асистент за служителите</span>
                  <span className="block text-xs text-slate-500">Продавачи, Офис, шофьори, счетоводители (само отметнатите долу). Изключено: само администраторите.</span>
                </span>
                {saving === 'staff_enabled' && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
              </label>
              <label className={`flex items-start gap-3 px-3 py-3 ${state.staff_enabled ? 'cursor-pointer' : 'opacity-50'}`}>
                <Checkbox checked={!!state.staff_actions} disabled={saving !== null || !state.staff_enabled} onCheckedChange={v => setSwitch('staff_actions', v === true)} className="mt-0.5" />
                <span className="flex-1 text-sm">
                  <span className="font-medium">Действия за служителите</span>
                  <span className="block text-xs text-slate-500">
                    Асистентът подготвя за човека заявка към Офис, молба за отпуск, „Готово“ на задача и файл с неговите цифри.
                    Всяко е карта с бутон: нищо не става без натискане, и всяко влиза в Дневника с името му.
                  </span>
                </span>
                {saving === 'staff_actions' && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
              </label>
            </div>
          )}

          <div className="divide-y rounded-md border bg-white">
            {state.people.map(a => (
              <label key={a.id} className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                <Checkbox
                  checked={a.granted}
                  disabled={saving !== null}
                  onCheckedChange={v => toggle(a, v === true)}
                />
                <span className="min-w-0 flex-1 text-sm">
                  {a.name}
                  <span className="block text-xs text-slate-500">{a.roles}{!a.admin && !state.staff_enabled && a.granted ? ' · чака ключа горе' : ''}</span>
                </span>
                {a.spent_usd > 0 && <Meta as="span">{a.spent_usd.toFixed(2)} $ този месец</Meta>}
                {saving === a.id && <Loader2 className="h-4 w-4 animate-spin text-slate-400" />}
              </label>
            ))}
          </div>
          <Meta>
            За начало: един обект и Офис за седмица, после всички. Кажете на хората да не пишат имена, телефони или здравни
            данни на клиенти: въпросът отива при DeepSeek. Всички разговори се виждат долу в „Разговори“.
          </Meta>

          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="ai-cap">Месечен таван ($)</Label>
              <Input id="ai-cap" inputMode="decimal" value={cap} onChange={e => setCap(e.target.value)} className="w-32" />
            </div>
            <Button variant="outline" onClick={saveCap} disabled={saving !== null}>
              {saving === 'cap' && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Запази тавана
            </Button>
          </div>
          <Meta>Похарчени този месец: {state.spent_usd.toFixed(2)} $. Щом стигнат тавана, асистентът спира до 1-во число.</Meta>
          <AssistantLog />
        </>
      )}
    </div>
  )
}
