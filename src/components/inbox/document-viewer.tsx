'use client'

/**
 * The document beside what was read from it (Владимир, 11.12: „сплит вю … да се
 * вижда кое от къде е взело“). „Оригинал“ shows the PDF or picture as it came;
 * „Текст“ shows the text the document was read from, and marks where the value a
 * person points at on the right was found.
 */
import { useEffect, useMemo, useRef } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Meta } from '@/components/ui/text'
import { cn } from '@/lib/utils'

export type ViewerTab = 'file' | 'text'

function termPattern(terms: string[]): RegExp | null {
  const parts = terms
    .map(t => t.trim())
    .filter(t => t.length >= 2)
    .map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
  if (!parts.length) return null
  // Longest first, so a full name wins over a word of it.
  parts.sort((a, b) => b.length - a.length)
  return new RegExp(`(${parts.join('|')})`, 'giu')
}

/** The text split into plain and marked pieces. */
export function markPieces(text: string, terms: string[]): { text: string; mark: boolean }[] {
  const re = termPattern(terms)
  if (!re) return [{ text, mark: false }]
  const out: { text: string; mark: boolean }[] = []
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), mark: false })
    out.push({ text: m[0], mark: true })
    last = m.index! + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last), mark: false })
  return out
}

export function DocumentViewer({ docId, fileKind, hasFile, text, terms, tab, onTab, className }: {
  docId: string
  fileKind: string
  hasFile: boolean
  text: string | null
  terms: string[]
  tab: ViewerTab
  onTab: (t: ViewerTab) => void
  className?: string
}) {
  const showable = hasFile && (fileKind === 'pdf' || fileKind === 'image')
  const pieces = useMemo(() => (text ? markPieces(text, terms) : []), [text, terms])
  const found = pieces.some(p => p.mark)
  const box = useRef<HTMLDivElement>(null)

  // Bring the first mark into view inside the text box (not the whole page).
  useEffect(() => {
    if (tab !== 'text' || !box.current) return
    const mark = box.current.querySelector('mark')
    if (mark) box.current.scrollTop = Math.max(0, (mark as HTMLElement).offsetTop - box.current.clientHeight / 3)
  }, [pieces, tab])

  const fileUrl = `/api/inbox/documents/${docId}/file`
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)} data-testid="inbox-viewer">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border bg-white p-0.5" role="tablist" aria-label="Документът">
          {showable && (
            <button type="button" role="tab" aria-selected={tab === 'file'} onClick={() => onTab('file')}
              className={cn('rounded px-3 py-1 text-sm', tab === 'file' ? 'bg-slate-900 text-white' : 'text-slate-700')}>Оригинал</button>
          )}
          {text && (
            <button type="button" role="tab" aria-selected={tab === 'text'} onClick={() => onTab('text')}
              className={cn('rounded px-3 py-1 text-sm', tab === 'text' ? 'bg-slate-900 text-white' : 'text-slate-700')}>Текст</button>
          )}
        </div>
        {hasFile && (
          <Button asChild variant="ghost" size="sm">
            <a href={fileUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="mr-1.5 h-4 w-4" />В нов прозорец</a>
          </Button>
        )}
      </div>

      {tab === 'file' && showable && (
        fileKind === 'pdf'
          ? <iframe src={`${fileUrl}?inline=1#view=FitH`} title="Документът" className="h-[75vh] w-full rounded-md border bg-white" />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={`${fileUrl}?inline=1`} alt="Документът" className="max-h-[75vh] w-full rounded-md border bg-white object-contain" />
      )}
      {tab === 'file' && !showable && (
        <Meta>Този вид файл не се показва тук.{text ? ' Вижте „Текст“.' : ''}</Meta>
      )}

      {tab === 'text' && text && (
        <>
          <div ref={box} className="relative h-[75vh] overflow-auto rounded-md border bg-white p-3">
            <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-800">
              {pieces.map((p, i) => (p.mark ? <mark key={i} className="rounded bg-amber-200 px-0.5 text-slate-900">{p.text}</mark> : <span key={i}>{p.text}</span>))}
            </pre>
          </div>
          <Meta>
            {terms.length
              ? (found ? 'Жълтото е мястото в документа, откъдето е взето посоченото вдясно.' : 'Посоченото вдясно не се намира дума по дума в текста (AI го е преписал по друг начин).')
              : 'Посочете ред или поле вдясно, за да видите откъде е взето.'}
          </Meta>
        </>
      )}
      {tab === 'text' && !text && (
        <Meta>Документът е прочетен от снимка: няма текст, в който да се покаже откъде е взето. Вижте „Оригинал“.</Meta>
      )}
    </div>
  )
}
