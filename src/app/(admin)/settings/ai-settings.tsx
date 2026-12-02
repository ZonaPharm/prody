'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Hint, Meta, Note, SectionTitle } from '@/components/ui/text'
import { EXAMPLES_MAX, RULES_MAX } from '@/lib/ai/describe'
import { Loader2 } from 'lucide-react'

/**
 * How „Напиши с AI“ in the product form writes: rules and example descriptions, one set
 * for every admin. Until they are saved, each admin's old own rules are used.
 */
export function AiSettings() {
  const [rules, setRules] = useState('')
  const [examples, setExamples] = useState('')
  const [fromOwn, setFromOwn] = useState(false)
  const [ready, setReady] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/settings/ai-style')
      .then(r => r.json())
      .then(d => {
        if (d.error) { setError(d.error); return }
        setReady(d.ready !== false)
        setExamples(d.examples || '')
        if (d.rules) setRules(d.rules)
        else if (d.ownInstructions) { setRules(d.ownInstructions); setFromOwn(true) }
      })
      .catch(() => setError('Настройките не се прочетоха.'))
      .finally(() => setLoaded(true))
  }, [])

  const handleSave = async () => {
    setLoading(true)
    setError('')
    setSaved(false)
    try {
      const res = await fetch('/api/settings/ai-style', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules, examples }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Грешка при запис')
      setSaved(true)
      setFromOwn(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Грешка')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="mb-8 max-w-3xl space-y-4">
      <SectionTitle>Как AI пише описанията</SectionTitle>
      <Hint small>
        За бутона „Напиши с AI“ в продукта. AI чете страницата от „URL на източник“ и пише описанието по тези правила и примери,
        толкова кратко, че да се събере на етикета. Важат за всички. Текстът се предлага и се слага само ако натиснеш „Сложи“.
      </Hint>
      {!ready && <Note tone="warn" small>Базата още не е готова за общите правила: трябва да се пусне SQL-ът. Дотогава AI ползва личните инструкции.</Note>}
      {error && <Note tone="danger" small>{error}</Note>}
      {saved && <Note tone="success" small>Запазено. Важи за всички от следващото „Напиши с AI“.</Note>}

      <div className="space-y-2">
        <Label htmlFor="ai-rules">Правила</Label>
        <Textarea
          id="ai-rules"
          rows={6}
          maxLength={RULES_MAX}
          value={rules}
          disabled={!loaded}
          onChange={e => { setRules(e.target.value); setSaved(false) }}
          placeholder={'Например:\nПиши на „Вие“, кратко и ясно.\nПърво за какво е продуктът, после основните съставки.\nБез „най-добрият“, „чудодеен“ и удивителни.'}
        />
        <Meta>
          Тон, какво да има и какво да няма. До {RULES_MAX} знака.
          {fromOwn && ' Взети са от твоите стари лични инструкции: запази ги, за да важат за всички.'}
        </Meta>
      </div>

      <div className="space-y-2">
        <Label htmlFor="ai-examples">Примерни описания</Label>
        <Textarea
          id="ai-examples"
          rows={10}
          maxLength={EXAMPLES_MAX}
          value={examples}
          disabled={!loaded}
          onChange={e => { setExamples(e.target.value); setSaved(false) }}
          placeholder={'Сложи 2–3 описания, които харесваш, по едно на абзац. Например:\n\nНощен крем с масло от шипка. Подхранва и възстановява кожата, докато спите. За суха и нормална кожа.\n\nБилков чай с мента и лайка. Успокоява стомаха след хранене. 20 филтърни пакетчета.'}
        />
        <Meta>AI пише в същия стил и с подобна дължина. Раздели примерите с празен ред. До {EXAMPLES_MAX} знака.</Meta>
      </div>

      <Button onClick={handleSave} disabled={loading || !loaded || !ready}>
        {loading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Записване...</> : 'Запази'}
      </Button>
    </div>
  )
}
