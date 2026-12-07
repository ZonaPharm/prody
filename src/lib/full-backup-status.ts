/**
 * How the full nightly database backup is doing, from the rows the GitHub
 * Action „Пълен бекъп на базата“ writes into public.backup_runs.
 *
 * Pure: the nightly job (/api/cron/backup) and Настройки → Бекъпи read the
 * rows and pass them here. The point is the case nobody would otherwise
 * notice: the Action did not run at all (secret expired, GitHub stopped the
 * schedule), which leaves no failed run to look at, only an old good one.
 */

export interface FullBackupRun {
  started_at: string
  finished_at: string
  status: 'ok' | 'warning' | 'failed'
  stored_in: 'r2' | 'github' | null
  object_key: string | null
  size_bytes: number | null
  tables: number | null
  total_rows: number | null
  restore_checked: boolean
  not_included: string | null
  /** Storage files (photos) in R2 after the run; null when that step did not run. */
  files: number | null
  files_bytes: number | null
  error: string | null
  run_url: string | null
}

export type FullBackupLevel = 'ok' | 'warning' | 'failed' | 'not_set_up'

export interface FullBackupAssessment {
  level: FullBackupLevel
  /** One sentence for people: what is the state. */
  message: string
  /** The newest run that left a usable, restore-checked backup. */
  lastGood: FullBackupRun | null
  /** The newest run of any kind. */
  latest: FullBackupRun | null
}

/**
 * The Action runs at 00:37 UTC (with fallback starts at 02:07 and 04:47 UTC
 * when that one did not leave a backup) and the app's check at 03:00 UTC.
 * "Last night" begins at 00:00 UTC; until 02:30 UTC the night is still under
 * way, so the night before counts. A good backup made during the previous day
 * (e.g. a manual run at noon) does not stand in for tonight's: on 07.12.2026
 * the scheduled run never started, and an age limit of 26 h hid it because a
 * manual run had finished 17 h earlier.
 */
export const NIGHT_GRACE_MINUTES = 150

/** The moment from which a backup counts as last night's. */
export function lastNightStart(now: Date): Date {
  const shifted = new Date(now.getTime() - NIGHT_GRACE_MINUTES * 60_000)
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()))
}

function usable(r: FullBackupRun): boolean {
  return (r.status === 'ok' || r.status === 'warning') && r.restore_checked && !!r.stored_in
}

/** @param runs any order; newest is found by finished_at. */
export function assessFullBackup(runs: FullBackupRun[], now: Date): FullBackupAssessment {
  const sorted = [...runs].sort((a, b) => b.finished_at.localeCompare(a.finished_at))
  const latest = sorted[0] ?? null
  const lastGood = sorted.find(usable) ?? null

  if (!latest) {
    return {
      level: 'not_set_up',
      message: 'Пълният бекъп още не е минал нито веднъж (тайните в GitHub още не са добавени или Action-ът не е пускан).',
      lastGood: null,
      latest: null,
    }
  }

  if (!lastGood || new Date(lastGood.finished_at).getTime() < lastNightStart(now).getTime()) {
    const since = lastGood ? `Последният добър е от ${sofia(lastGood.finished_at)}.` : 'Досега няма нито един добър.'
    const why = latest.status === 'failed' && latest.error ? ` Последният опит: ${latest.error}` : ''
    return {
      level: 'failed',
      message: `Няма пълен бекъп от последната нощ. ${since}${why}`,
      lastGood,
      latest,
    }
  }

  if (lastGood.status === 'warning') {
    return {
      level: 'warning',
      message: `Пълният бекъп е направен и проверен, но с бележка: ${lastGood.error || 'вижте подробностите'}`,
      lastGood,
      latest,
    }
  }

  if (latest.status === 'failed' && latest !== lastGood) {
    return {
      level: 'warning',
      message: `Има добър пълен бекъп от ${sofia(lastGood.finished_at)}, но следващ опит не мина: ${latest.error || 'вижте подробностите'}`,
      lastGood,
      latest,
    }
  }

  return {
    level: 'ok',
    message: `Пълен бекъп: ${sofia(lastGood.finished_at)}, ${lastGood.tables ?? '?'} таблици, ` +
      `${(lastGood.total_rows ?? 0).toLocaleString('bg-BG')} реда, ${sizeText(lastGood.size_bytes)}, ` +
      `възстановяването е проверено, пази се в ${placeText(lastGood.stored_in)}` +
      (lastGood.files != null ? `; снимки: ${lastGood.files} (${sizeText(lastGood.files_bytes)}).` : '.'),
    lastGood,
    latest,
  }
}

export function placeText(storedIn: FullBackupRun['stored_in']): string {
  return storedIn === 'r2' ? 'Cloudflare R2' : storedIn === 'github' ? 'GitHub (резервно)' : '—'
}

export function sizeText(bytes: number | null): string {
  if (!bytes) return '?'
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`
}

function sofia(iso: string): string {
  return new Date(iso).toLocaleString('bg-BG', {
    timeZone: 'Europe/Sofia', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  })
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** For the morning backup e-mail. */
export function fullBackupSummaryHtml(a: FullBackupAssessment): string {
  const icon = a.level === 'ok' ? '✅' : a.level === 'not_set_up' ? 'ℹ️' : a.level === 'warning' ? '⚠️' : '❌'
  const link = a.latest?.run_url ? ` <a href="${escapeHtml(a.latest.run_url)}">Подробности</a>` : ''
  return `<p><strong>${icon} ${escapeHtml(a.message)}</strong>${link}</p>`
}

/** Whether the admins get a separate warning e-mail. Not before the first run. */
export function needsFullBackupAlert(a: FullBackupAssessment): boolean {
  return a.level === 'failed' || a.level === 'warning'
}
