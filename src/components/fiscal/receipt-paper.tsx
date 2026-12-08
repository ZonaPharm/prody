import { cn } from '@/lib/utils'
import { klenSegments } from '@/lib/fiscal/klen'

/**
 * A receipt as the device printed it: its own lines, in a fixed-width font, on a
 * strip of paper. 42 characters a line on the Datecs DP-150. Text the device printed
 * in double width (marked „^X“ in its copy) is shown bold and twice as wide, in the
 * same two columns, so the lines stay in line like on the paper.
 */
export function ReceiptPaper({ lines, className, faded }: { lines: string[]; className?: string; faded?: boolean }) {
  return (
    <div className={cn('mx-auto w-full max-w-[25rem] overflow-x-auto rounded-sm border border-slate-200 bg-white px-3 py-4 shadow-sm', faded && 'bg-slate-50', className)}>
      <pre className={cn('whitespace-pre font-mono text-[12px] leading-[1.35] text-slate-900', faded && 'text-slate-600')}
        data-testid="receipt-paper">
        {lines.map((line, i) => (
          <span key={i}>
            {i > 0 && '\n'}
            {klenSegments(line).map((s, j) => s.wide
              ? [...s.text].map((ch, k) => (
                  <span key={`${j}-${k}`} className="inline-block w-[2ch] origin-left scale-x-[2] font-bold">{ch}</span>
                ))
              : <span key={j}>{s.text}</span>)}
          </span>
        ))}
      </pre>
    </div>
  )
}
