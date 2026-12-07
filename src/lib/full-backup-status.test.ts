import { describe, expect, it } from 'vitest'
import { assessFullBackup, fullBackupSummaryHtml, needsFullBackupAlert, type FullBackupRun } from './full-backup-status'

// The app's check runs at 03:00 UTC; the Action at 00:37 UTC.
const NOW = new Date('2026-12-07T03:00:00Z')

function run(finished: string, over: Partial<FullBackupRun> = {}): FullBackupRun {
  return {
    started_at: finished, finished_at: finished, status: 'ok', stored_in: 'r2',
    object_key: 'daily/x.tar.gpg', size_bytes: 5 * 1024 * 1024, tables: 112, total_rows: 60000,
    restore_checked: true, not_included: null, files: 963, files_bytes: 217 * 1024 * 1024, error: null, run_url: 'https://github.com/x/runs/1',
    ...over,
  }
}

describe('assessFullBackup', () => {
  it('is ok with a checked backup from last night', () => {
    const a = assessFullBackup([run('2026-12-06T00:45:00Z'), run('2026-12-07T00:45:00Z')], NOW)
    expect(a.level).toBe('ok')
    expect(a.lastGood?.finished_at).toBe('2026-12-07T00:45:00Z')
    expect(a.message).toContain('112 таблици')
    expect(a.message).toContain('Cloudflare R2')
    expect(a.message).toContain('снимки: 963 (217.0 MB)')
    expect(needsFullBackupAlert(a)).toBe(false)
  })

  it('fails when last night produced nothing, even though the night before was fine', () => {
    // The Action did not run at all: no failed row, only an old good one.
    const a = assessFullBackup([run('2026-12-06T00:45:00Z')], NOW)
    expect(a.level).toBe('failed')
    expect(a.message).toContain('Няма пълен бекъп от последната нощ')
    expect(needsFullBackupAlert(a)).toBe(true)
  })

  it('still accepts last night\'s run when it started two hours late', () => {
    expect(assessFullBackup([run('2026-12-07T02:50:00Z')], NOW).level).toBe('ok')
  })

  it('fails when tonight\'s run never started, even after a good manual run yesterday', () => {
    // 07.12.2026: no scheduled run at all; a manual run had finished at 10:08 UTC
    // the day before, 17 h earlier. An age limit let that pass for tonight's.
    const a = assessFullBackup([run('2026-12-06T10:08:46Z')], NOW)
    expect(a.level).toBe('failed')
    expect(needsFullBackupAlert(a)).toBe(true)
  })

  it('does not call the night missing while it is still under way', () => {
    // Settings page opened at 01:00 UTC: tonight's run may still be going.
    expect(assessFullBackup([run('2026-12-06T00:45:00Z')], new Date('2026-12-07T01:00:00Z')).level).toBe('ok')
    expect(assessFullBackup([run('2026-12-06T00:45:00Z')], new Date('2026-12-07T02:31:00Z')).level).toBe('failed')
  })

  it('fails when last night failed and says why', () => {
    const a = assessFullBackup([
      run('2026-12-06T00:45:00Z'),
      run('2026-12-07T00:45:00Z', { status: 'failed', restore_checked: false, stored_in: null, error: 'Бекъпът не мина (pg_dump).' }),
    ], NOW)
    expect(a.level).toBe('failed')
    expect(a.message).toContain('pg_dump')
  })

  it('does not count a backup whose restore was not checked', () => {
    const a = assessFullBackup([run('2026-12-07T00:45:00Z', { restore_checked: false })], NOW)
    expect(a.level).toBe('failed')
    expect(a.lastGood).toBeNull()
  })

  it('does not count a backup that was stored nowhere', () => {
    expect(assessFullBackup([run('2026-12-07T00:45:00Z', { stored_in: null })], NOW).level).toBe('failed')
  })

  it('warns when the backup is good but kept only in GitHub', () => {
    const a = assessFullBackup([run('2026-12-07T00:45:00Z', {
      status: 'warning', stored_in: 'github', error: 'Не е качен в Cloudflare R2; пази се в GitHub 30 дни.',
    })], NOW)
    expect(a.level).toBe('warning')
    expect(a.message).toContain('Cloudflare R2')
    expect(needsFullBackupAlert(a)).toBe(true)
  })

  it('warns when a later manual run failed after a good one', () => {
    const a = assessFullBackup([
      run('2026-12-07T00:45:00Z'),
      run('2026-12-07T02:00:00Z', { status: 'failed', restore_checked: false, stored_in: null, error: 'x' }),
    ], NOW)
    expect(a.level).toBe('warning')
  })

  it('is not set up before the first run, and does not alert', () => {
    const a = assessFullBackup([], NOW)
    expect(a.level).toBe('not_set_up')
    expect(needsFullBackupAlert(a)).toBe(false)
  })
})

describe('fullBackupSummaryHtml', () => {
  it('escapes the message and links the run', () => {
    const a = assessFullBackup([run('2026-12-07T00:45:00Z', { status: 'failed', restore_checked: false, error: '<b>x</b>' })], NOW)
    const html = fullBackupSummaryHtml(a)
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(html).toContain('href="https://github.com/x/runs/1"')
  })
})
