'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Loader2, Save, Search } from 'lucide-react'
import { Hint, Meta, Note } from '@/components/ui/text'

interface Product {
  id: string
  name: string
  min_quantity: number | null
}

export function MinQtyManager({ products }: { products: Product[] }) {
  const router = useRouter()
  const [minQtys, setMinQtys] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {}
    products.forEach(p => { map[p.id] = p.min_quantity ?? 5 })
    return map
  })
  const [saving, setSaving] = useState<string | null>(null)
  const [saved, setSaved] = useState<Set<string>>(new Set())
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')

  // A long list on a phone is slow to scroll: a search, and at most SHOWN rows at once.
  const SHOWN = 200
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? products.filter(p => p.name.toLowerCase().includes(q)) : products
  }, [products, query])

  const saveOne = async (productId: string) => {
    setSaving(productId)
    setError('')
    try {
      const res = await fetch('/api/products/update-min-qty', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: productId, min_quantity: minQtys[productId] }),
      })
      // A failed save used to show ✓ all the same.
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || 'Не се запази')
      }
      setSaved(prev => new Set([...prev, productId]))
      setTimeout(() => setSaved(prev => {
        const next = new Set(prev)
        next.delete(productId)
        return next
      }), 2000)
      router.refresh()
    } catch (e: any) {
      setError(`${products.find(p => p.id === productId)?.name ?? 'Продуктът'}: ${e.message}`)
    } finally {
      setSaving(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Минимални количества по продукти</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Hint small>Под това количество продуктът излиза в „Ниски наличности“. Сменете числото и натиснете иконата за запис на реда.</Hint>
        <div className="relative max-w-sm">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="Търси продукт" aria-label="Търси продукт" className="pl-8" />
        </div>
        {error && <Note tone="danger" small>{error}</Note>}
        <div className="rounded-lg border overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Продукт</th>
                <th className="text-center px-4 py-3 font-medium w-32">Мин. к-во</th>
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {matches.slice(0, SHOWN).map(p => (
                <tr key={p.id} className="border-b last:border-0 hover:bg-slate-50/50">
                  <td className="px-4 py-2 font-medium">{p.name}</td>
                  <td className="px-4 py-2">
                    <Input
                      type="number"
                      min="0"
                      className="w-20 h-8 text-sm mx-auto text-center"
                      value={minQtys[p.id] ?? 5}
                      onChange={e => setMinQtys(prev => ({ ...prev, [p.id]: parseInt(e.target.value) || 0 }))}
                    />
                  </td>
                  <td className="px-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Запази ${p.name}`}
                      disabled={saving === p.id}
                      onClick={() => saveOne(p.id)}
                    >
                      {saving === p.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : saved.has(p.id) ? (
                        <span className="text-green-600 text-xs">✓</span>
                      ) : (
                        <Save className="h-3 w-3" />
                      )}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {matches.length === 0 && <Meta>Няма продукт с това име.</Meta>}
        {matches.length > SHOWN && <Meta>Показани са първите {SHOWN} от {matches.length}. Потърсете по име, за да намерите останалите.</Meta>}
      </CardContent>
    </Card>
  )
}
