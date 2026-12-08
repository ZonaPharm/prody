import { NextRequest, NextResponse } from 'next/server'
import { runBackup } from '@/lib/backup'
import { reportBackupFailure } from '@/lib/backup-alert'
import { runIntegrityCheck, integritySummaryHtml, sendIntegrityAlert } from '@/lib/integrity-check'
import { sweepUploads } from '@/lib/assistant/uploads'
import { syncCourierStatuses } from '@/lib/couriers/service'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkFullBackup, sendFullBackupAlert } from '@/lib/full-backup-check'
import { fullBackupSummaryHtml } from '@/lib/full-backup-status'
import { afterDispatch, dispatchFullBackup, shouldDispatch } from '@/lib/full-backup-dispatch'
import { sendErrorAlert } from '@/lib/errors/alert'
import { cleanupOldErrors } from '@/lib/errors/server'
import { dailyOkAlert } from '@/lib/discord/format'
import { sendDiscordAlert } from '@/lib/discord/send'

export const runtime = 'nodejs'
export const maxDuration = 300

/**
 * Nightly database backup.
 *
 * Authentication is the Authorization header Vercel sends with its own cron
 * requests, not a query parameter. vercel.json used to carry the secret in the
 * path as ${CRON_SECRET}, which Vercel does not interpolate — it requested that
 * literal string every night from 12 May onwards, this route compared it to the
 * real secret, and returned 401 every time. 117 nights, silently.
 *
 * Reading the header also keeps the secret out of request logs and out of the
 * repository, where the path form put it.
 */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET

  if (!expected) {
    // Never allow an unset secret to mean "open to everyone".
    return NextResponse.json({ error: 'CRON_SECRET is not configured' }, { status: 500 })
  }

  const header = request.headers.get('authorization')
  // The query parameter is still accepted so the existing manual trigger and
  // any bookmarked URL keep working.
  const param = new URL(request.url).searchParams.get('secret')

  const authorised = header === `Bearer ${expected}` || param === expected

  if (!authorised) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // The data check rides on this job rather than a cron of its own: this one is
  // proven to run every night, and a second schedule would be one more thing
  // that can stop silently. It goes first, is read-only, and never throws, so
  // it cannot hold up the backup — and it still runs if the backup fails.
  const integrity = await runIntegrityCheck()

  // The full backup (GitHub Action, every table, restore-checked) reports into
  // backup_runs; its state goes at the top of the morning e-mail, and a missing
  // or failed night gets an e-mail of its own. Read-only, never throws.
  let fullBackup = await checkFullBackup()
  // GitHub does not always start the scheduled run: then start it from here.
  if (shouldDispatch(fullBackup)) {
    fullBackup = afterDispatch(fullBackup, await dispatchFullBackup())
  }

  const result = await runBackup(fullBackupSummaryHtml(fullBackup) + integritySummaryHtml(integrity))

  // A backup that fails quietly is the reason this went unnoticed for four
  // months. Tell someone.
  if (result.status !== 'ok') {
    await reportBackupFailure(result)
  }

  await sendIntegrityAlert(integrity)
  await sendFullBackupAlert(fullBackup)

  // Where our courier shipments are: delivered ones become "Получена". Rides on this
  // job like the data check; never throws, and a courier without keys is skipped.
  const couriers = await syncCourierStatuses(createAdminClient()).catch(e => ({
    checked: 0, arrived: 0, errors: [e instanceof Error ? e.message : String(e)],
  }))

  // App errors: e-mail the new ones that waited out the one-an-hour limit, and
  // forget the ones not seen for 90 days. Neither throws.
  await sendErrorAlert({ force: true })
  const errorsDeleted = await cleanupOldErrors()

  // „Сутрин всичко е наред“ in Discord, when ticked: one line, so that its
  // absence is itself the alarm. Never throws.
  const { count: openErrors } = await (createAdminClient().from('app_errors') as any)
    .select('id', { count: 'exact', head: true })
    .is('resolved_at', null)
    .then((r: any) => r, () => ({ count: null }))
  await sendDiscordAlert(dailyOkAlert({ fullBackup, appBackup: result, integrity, openErrors: openErrors ?? null }, process.env.NEXT_PUBLIC_SITE_URL))

  // Files attached to the AI assistant and never used (the page was closed
  // between upload and question). Never throws, so it cannot fail the backup.
  const assistantUploadsRemoved = await sweepUploads(createAdminClient().storage as any)

  const statusCode = result.status === 'ok' ? 200 : 500
  return NextResponse.json({ ...result, integrity, fullBackup: { level: fullBackup.level, message: fullBackup.message }, couriers, errorsDeleted, assistantUploadsRemoved }, { status: statusCode })
}
