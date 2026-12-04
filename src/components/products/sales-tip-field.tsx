'use client'

import { useState } from 'react'
import { Lightbulb, Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Meta, Note } from '@/components/ui/text'
import { SALES_TIP_MAX } from '@/lib/ai/sales-tip'

/**
 * „Как да го предложите“: one or two sentences for the sellers, shown in the till's
 * morning window „Днес може да предложите“ when the product has been standing in a
 * store. „Напиши с AI“ only proposes: the text goes in with „Сложи“ and is saved
 * with the product.
 */
export function SalesTipField({ value, onChange, texts }: {
  value: string
  onChange: (v: string) => void
  texts: { name: string; description: string; usage: string; ingredients: string; warnings: string }
}) {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [proposal, setProposal] = useState<string | null>(null)
  const canAsk = Boolean(texts.name.trim() && (texts.description.trim() || texts.usage.trim()))

  const ask = async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/ai/sales-tip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(texts),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'AI грешка'); return }
      setProposal(String(data.tip || ''))
    } catch {
      setError('Грешка при свързване с AI')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="sales_tip" className="flex items-center gap-1.5 text-sm font-medium">
          <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden />
          Как да го предложите (за продавачите)
        </label>
        <Button type="button" variant="outline" size="sm" onClick={ask} disabled={loading || !canAsk}
          title={canAsk ? 'AI пише кратък съвет от описанието и начина на употреба' : 'Първо попълнете описанието или начина на употреба'}>
          {loading ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Sparkles className="mr-1 h-3 w-3" />}
          {loading ? 'AI пише…' : 'Напиши с AI'}
        </Button>
      </div>
      <Hint small>
        Показва се на продавачите сутрин в Каса, когато продуктът стои в магазина им. Едно-две изречения: на кого и кога да го предложат.
        Ако е празно, вместо това се показва началото на описанието.
      </Hint>
      <Textarea id="sales_tip" rows={2} maxLength={SALES_TIP_MAX} value={value} onChange={e => onChange(e.target.value)}
        placeholder="Напр. Предложете го на клиенти, които купуват крем за ръце през зимата." />
      <Meta>{value.length}/{SALES_TIP_MAX} знака</Meta>
      {error && <Note tone="danger" small>{error}</Note>}
      {proposal !== null && (
        <div className="space-y-2 rounded-md border-2 border-violet-200 bg-violet-50/50 p-2.5" data-testid="sales-tip-proposal">
          <div className="text-sm font-medium">Предложение от AI</div>
          <Hint small>Проверете текста: AI може да сбърка. Можете да го поправите тук.</Hint>
          <Textarea rows={2} maxLength={SALES_TIP_MAX} value={proposal} onChange={e => setProposal(e.target.value)} />
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={!proposal.trim()}
              onClick={() => { onChange(proposal.trim()); setProposal(null) }}>Сложи</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setProposal(null)}>Откажи</Button>
          </div>
        </div>
      )}
    </div>
  )
}
