import type { FullBackupAssessment } from '@/lib/full-backup-status'

/**
 * Starts the GitHub Action „Пълен бекъп на базата“ from the app's nightly job.
 *
 * GitHub does not promise to start a scheduled workflow: on 07.12 and 08.12.2026
 * none of the three night starts (00:37, 02:07, 04:47 UTC) ran on time. The
 * Vercel cron has run every night, so when it finds no good backup since 00:00
 * UTC it starts one itself.
 *
 * Needs GITHUB_ACTIONS_TOKEN (fine-grained, ZonaPharm/prody only, Actions: read
 * and write) in Vercel Production. Without it nothing is tried and the usual
 * alert goes out. Never throws.
 */

export const BACKUP_REPO = 'ZonaPharm/prody'
export const BACKUP_WORKFLOW = 'full-backup.yml'

export type DispatchResult = { ok: true } | { ok: false; reason: 'no_token' | 'failed'; error?: string }

/** Only a missing night is worth a start: not a warning, not before the first run. */
export function shouldDispatch(a: FullBackupAssessment): boolean {
  return a.level === 'failed'
}

export async function dispatchFullBackup(token = process.env.GITHUB_ACTIONS_TOKEN): Promise<DispatchResult> {
  if (!token) return { ok: false, reason: 'no_token' }
  try {
    const res = await fetch(`https://api.github.com/repos/${BACKUP_REPO}/actions/workflows/${BACKUP_WORKFLOW}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'prody-nightly',
      },
      body: JSON.stringify({ ref: 'main' }),
      signal: AbortSignal.timeout(15_000),
      cache: 'no-store',
    })
    if (res.status === 204 || res.ok) return { ok: true }
    return { ok: false, reason: 'failed', error: `GitHub отговори ${res.status}` }
  } catch (e) {
    return { ok: false, reason: 'failed', error: e instanceof Error ? e.message : String(e) }
  }
}

/**
 * What the morning e-mail and the alerts say after the night was missing.
 * Started: no alert (the Action itself tells Discord if it then fails), only a
 * note in the morning e-mail. Not started: the usual alert, with the reason.
 */
export function afterDispatch(a: FullBackupAssessment, d: DispatchResult): FullBackupAssessment {
  if (d.ok) {
    return {
      ...a,
      level: 'ok',
      message: 'Тази нощ GitHub не стартира пълния бекъп сам; приложението го стартира току-що (трае около 3 минути). Ако не мине, ще дойде отделно съобщение.',
    }
  }
  if (d.reason === 'failed') {
    return { ...a, message: `${a.message} Опитах да го стартирам от приложението, но не стана: ${d.error ?? 'неизвестна грешка'}.` }
  }
  return a
}
