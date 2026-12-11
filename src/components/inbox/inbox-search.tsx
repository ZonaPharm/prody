'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'

/** Search in all incoming documents: number, company, ЕИК, product, any word of the text. */
export function InboxSearch({ initial }: { initial: string }) {
  const router = useRouter()
  const [q, setQ] = useState(initial)
  const go = (v: string) => router.push(v.trim() ? `/deliveries/inbox?q=${encodeURIComponent(v.trim())}` : '/deliveries/inbox')
  return (
    <form className="relative" role="search" onSubmit={e => { e.preventDefault(); go(q) }}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <Input value={q} onChange={e => setQ(e.target.value)} maxLength={200} className="h-10 bg-white pl-9 pr-9"
        placeholder="Търси във всички документи: номер, фирма, ЕИК, продукт, дума от текста" aria-label="Търси в документите" data-testid="inbox-search" />
      {q && (
        <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Изчисти" onClick={() => { setQ(''); go('') }}>
          <X className="h-4 w-4" />
        </button>
      )}
    </form>
  )
}
