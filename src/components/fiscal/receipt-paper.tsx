import { cn } from '@/lib/utils'

/**
 * A receipt as the device printed it: its own lines, in a fixed-width font, on a
 * strip of paper. 42 characters a line on the Datecs DP-150.
 */
export function ReceiptPaper({ lines, className, faded }: { lines: string[]; className?: string; faded?: boolean }) {
  return (
    <div className={cn('mx-auto w-full max-w-[25rem] overflow-x-auto rounded-sm border border-slate-200 bg-white px-3 py-4 shadow-sm', faded && 'bg-slate-50', className)}>
      <pre className={cn('whitespace-pre font-mono text-[12px] leading-[1.35] text-slate-900', faded && 'text-slate-600')}
        data-testid="receipt-paper">{lines.join('\n')}</pre>
    </div>
  )
}
