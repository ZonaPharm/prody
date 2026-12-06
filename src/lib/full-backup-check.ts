import { createAdminClient } from '@/lib/supabase/admin'
import { isMissingTableError } from '@/lib/missing-table'
import { fullBackupAlert } from '@/lib/discord/format'
import { sendDiscordAlert } from '@/lib/discord/send'
import { assessFullBackup, fullBackupSummaryHtml, needsFullBackupAlert, type FullBackupAssessment, type FullBackupRun } from '@/lib/full-backup-status'

/**
 * The latest runs of the full backup (GitHub Action), newest first. Before
 * migration 20261216_backup_runs is applied the table does not exist: that
 * reads as "no runs yet", not as an error.
 */
export async function loadFullBackupRuns(limit = 14): Promise<FullBackupRun[]> {
  const admin = createAdminClient()
  const { data, error } = await (admin.from('backup_runs') as any)
    .select('started_at, finished_at, status, stored_in, object_key, size_bytes, tables, total_rows, restore_checked, not_included, files, files_bytes, error, run_url')
    .order('finished_at', { ascending: false })
    .limit(limit)
  if (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
  return (data || []) as FullBackupRun[]
}

/** Never throws: a failed read is itself reported as a failed check. */
export async function checkFullBackup(now = new Date()): Promise<FullBackupAssessment> {
  try {
    return assessFullBackup(await loadFullBackupRuns(), now)
  } catch (err: any) {
    return {
      level: 'failed',
      message: `Не можах да проверя пълния бекъп: ${err?.message || 'неизвестна грешка'}`,
      lastGood: null,
      latest: null,
    }
  }
}

/**
 * A separate e-mail to the active admins when the full backup is missing or
 * has a problem. Never throws.
 */
export async function sendFullBackupAlert(a: FullBackupAssessment): Promise<void> {
  if (!needsFullBackupAlert(a)) return
  await sendDiscordAlert(fullBackupAlert(a, process.env.NEXT_PUBLIC_SITE_URL))
  try {
    const admin = createAdminClient()
    const { data: settings } = await (admin.from('email_settings') as any)
      .select('*').limit(1).single()
    if (!settings) return

    const { data: admins } = await (admin.from('users') as any)
      .select('email').eq('role', 'admin').not('is_active', 'is', false)
    const recipients = (admins || []).map((u: any) => u.email).filter(Boolean)
    if (recipients.length === 0) return

    const nodemailer = await import('nodemailer')
    const transport = nodemailer.default.createTransport({
      host: settings.smtp_host,
      port: settings.smtp_port,
      secure: settings.smtp_port === 465,
      auth: { user: settings.smtp_user, pass: settings.smtp_pass },
    })

    const what = a.level === 'failed' ? 'Няма пълен бекъп от последната нощ' : 'Пълният бекъп има бележка'
    await transport.sendMail({
      from: settings.sender_email,
      to: recipients.join(', '),
      subject: `[Prody] ${a.level === 'failed' ? '❌' : '⚠️'} ${what}`,
      html: `${fullBackupSummaryHtml(a)}
<p>Пълният бекъп се прави всяка нощ от GitHub Action „Пълен бекъп на базата“
(ZonaPharm/prody → Actions). Там може да се пусне и ръчно: Run workflow.</p>`,
    })
  } catch (err: any) {
    console.error('Full backup alert could not be sent:', err?.message)
  }
}
