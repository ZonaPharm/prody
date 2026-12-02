'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Hint, Meta, Note } from '@/components/ui/text'
import { FIELD_LABEL, TEXT_FIELDS, type ProductTexts, type Proposal, type TextField } from '@/lib/ai/describe'
import { cn } from '@/lib/utils'

export type AiResult = { proposal: Proposal; pageNote: string | null; usedPage: boolean; missing?: TextField[] }

/**
 * What „Напиши с AI“ wrote, as a proposal: each text can be changed here and ticked or
 * not; „Сложи“ puts the ticked ones into the form (still to be saved), „Откажи“ drops all.
 * A field that already has text is not ticked, so nothing is replaced unless chosen.
 */
export function AiProposal({ result, current, labelMax, onApply, onCancel }: {
  result: AiResult
  current: ProductTexts
  /** About how many characters of description fit on the label, or null. */
  labelMax: number | null
  onApply: (p: Proposal) => void
  onCancel: () => void
}) {
  const fields = TEXT_FIELDS.filter(f => result.proposal[f])
  const [texts, setTexts] = useState<Proposal>(result.proposal)
  const [picked, setPicked] = useState<Record<TextField, boolean>>(() => {
    const out = {} as Record<TextField, boolean>
    for (const f of TEXT_FIELDS) out[f] = f === 'description' || !current[f].trim()
    return out
  })
  const chosen = fields.filter(f => picked[f] && (texts[f] ?? '').trim())

  const apply = () => {
    const out: Proposal = {}
    for (const f of chosen) out[f] = (texts[f] ?? '').trim()
    onApply(out)
  }

  return (
    <div className="space-y-3 rounded-lg border-2 border-violet-200 bg-violet-50/50 p-3">
      <div className="text-sm font-medium">Предложение от AI</div>
      {result.pageNote && <Note tone="warn" small>{result.pageNote} Писах само от сегашното описание.</Note>}
      {!result.pageNote && result.usedPage && <Meta>Написано от страницата на източника, по правилата в Настройки → AI.</Meta>}
      {result.missing && result.missing.length > 0 && (
        <Note tone="info" small>
          На страницата няма {result.missing.map(f => FIELD_LABEL[f].toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' и $1')}
          {' '}(или се зареждат отделно и не се виждат). Тях попълни на ръка.
        </Note>
      )}
      <Hint small>Провери текстовете: AI може да сбърка. Можеш да ги поправиш тук. Слагат се само отметнатите.</Hint>

      {fields.map(f => {
        const t = texts[f] ?? ''
        const over = f === 'description' && labelMax ? t.length > labelMax : false
        const replaces = !!current[f].trim()
        return (
          <div key={f} className="space-y-1">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
              <Checkbox checked={picked[f]} onCheckedChange={v => setPicked(p => ({ ...p, [f]: v === true }))} />
              {FIELD_LABEL[f]}
              {f !== 'description' && <span className="text-xs font-normal text-muted-foreground">({f === 'wpDescription' ? 'в „За уебсайта“' : 'в таб „Описание“'})</span>}
            </label>
            <Textarea
              value={t}
              rows={f === 'description' ? 4 : 3}
              className={cn('bg-white', !picked[f] && 'opacity-60')}
              onChange={e => setTexts(x => ({ ...x, [f]: e.target.value }))}
              aria-label={FIELD_LABEL[f]}
            />
            <div className="flex flex-wrap justify-between gap-x-3 text-xs">
              <span className={cn(replaces && picked[f] ? 'text-amber-700' : 'text-muted-foreground')}>
                {replaces ? (picked[f] ? 'Ще замени сегашния текст.' : 'Има текст: отметни, за да го замениш.') : 'Полето е празно.'}
              </span>
              {f === 'description' && labelMax && (
                <span className={cn('tabular-nums', over ? 'font-medium text-red-600' : 'text-muted-foreground')}>
                  {t.length} / ~{labelMax} знака за етикета{over ? ' (не се събира)' : ''}
                </span>
              )}
            </div>
          </div>
        )
      })}

      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={apply} disabled={chosen.length === 0}>
          Сложи{chosen.length > 1 ? ` (${chosen.length})` : ''}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>Откажи</Button>
      </div>
    </div>
  )
}
