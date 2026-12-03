'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Meta, Note, SectionTitle } from '@/components/ui/text'

/**
 * CEO switch: do admins see the computed sales figures (Табло charts, Днес and
 * Месец, top products, Отчети, exports by store or product)? Off by default
 * (Владимир, 2026-12-02); one click brings them back, no code change.
 */
export function AdminsFiguresSwitch({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggle = async () => {
    const next = !on
    setSaving(true)
    setError('')
    try {
      const r = await fetch('/api/ceo/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminsSeeFigures: next }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'Не се записа')
      setOn(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не се записа')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardContent className="space-y-3 p-3 sm:p-4">
        <SectionTitle>Какво виждат админите</SectionTitle>
        <label className="flex cursor-pointer items-start gap-3">
          <button type="button" role="switch" aria-checked={on} onClick={toggle} disabled={saving}
            className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${on ? 'bg-primary' : 'bg-slate-300'}`}>
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-900">
              Админите виждат сметнатите продажби
              {saving && <Loader2 className="ml-2 inline h-4 w-4 animate-spin" aria-hidden />}
            </span>
            <Meta as="span" className="block">
              {on
                ? 'Сега виждат: оборота по обекти с графиките, Днес и Месец, топ продуктите, Отчети и експорта по обекти и продукти.'
                : 'Сега не ги виждат. Виждат всяка продажба, могат да променят всичко и да изтеглят продажбите ред по ред и наличностите.'}
            </Meta>
            <Meta as="span" className="block">Печалбата, хората и тази страница остават само за вас.</Meta>
          </span>
        </label>
        {error && <Note tone="danger">{error}</Note>}
      </CardContent>
    </Card>
  )
}
