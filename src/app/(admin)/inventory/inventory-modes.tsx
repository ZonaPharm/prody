'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/text'
import { InventoryClient } from './inventory-client'
import { RevisionClient } from './revision-client'

type Store = { id: string; name: string }

/**
 * Инвентаризация: „Ревизия на обект“ (count a whole store on one screen) is the
 * usual way; „Един продукт“ is the old step-by-step correction with a reason
 * (повреден, изтекъл срок…), kept for single fixes.
 */
export function InventoryModes({ stores }: { stores: Store[] }) {
  const [mode, setMode] = useState<'revision' | 'single'>('revision')
  return (
    <div className="w-full max-w-4xl space-y-4">
      <PageHeader
        title="Инвентаризация"
        intro={mode === 'revision'
          ? 'Ревизия: преброявате целия обект и потвърждавате разликите наведнъж.'
          : 'Корекция на един продукт с причина: повреден, изтекъл срок, грешно въвеждане.'}
        actions={<Button asChild size="sm" variant="outline"><Link href="/inventory/movements">Наличност и движения</Link></Button>}
      />
      <div className="flex gap-2" role="tablist">
        <Button role="tab" aria-selected={mode === 'revision'} size="sm"
          variant={mode === 'revision' ? 'default' : 'outline'} onClick={() => setMode('revision')}>
          Ревизия на обект
        </Button>
        <Button role="tab" aria-selected={mode === 'single'} size="sm"
          variant={mode === 'single' ? 'default' : 'outline'} onClick={() => setMode('single')}>
          Един продукт
        </Button>
      </div>
      {mode === 'revision' ? <RevisionClient stores={stores} /> : <InventoryClient stores={stores} />}
    </div>
  )
}
