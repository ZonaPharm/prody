/**
 * 11.12.2026 (Владимир): when the seller runs the Z report from Prody, Prody first
 * makes them count the drawer („Затвори касата“), so a shortage against what was
 * reported is known at once, not searched for later.
 *
 * The count must come after the last sale, сторно or money in/out of the day
 * (countIsCurrent in cash-close.ts). Without an answer from Prody the count
 * cannot be kept, and the Z report is required every day, so then the seller may
 * still run it, with a warning.
 */
export type ZStep =
  | { phase: 'checking' }
  /** count first; `stale`: there is a count today, but something moved after it */
  | { phase: 'count'; stale: boolean }
  /** counted after the last sale: the Z report can run */
  | { phase: 'ready'; at: string; text: string }
  /** no answer from Prody: the Z report may run without the count */
  | { phase: 'offline' }

type Answer = {
  count_current?: boolean
  last?: { created_at: string; difference_text: string } | null
} | null | undefined

/** The answer of GET /api/pos/cash-close (null: no answer) → the step before the Z report. */
export function zStepFrom(answer: Answer): ZStep {
  if (!answer || typeof answer !== 'object') return { phase: 'offline' }
  if (answer.count_current && answer.last) {
    return { phase: 'ready', at: answer.last.created_at, text: answer.last.difference_text }
  }
  return { phase: 'count', stale: !!answer.last }
}

/** Only a current count or no connection lets the Z report run. */
export function zCanRun(step: ZStep | null): boolean {
  return step === null || step.phase === 'ready' || step.phase === 'offline'
}
