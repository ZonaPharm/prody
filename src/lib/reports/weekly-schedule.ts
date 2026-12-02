/**
 * When the weekly report e-mail goes out (Настройки → Имейл → „Седмичен отчет“).
 *
 * The free Vercel plan runs a scheduled job at most once a day, so the job runs
 * every morning and sends only on the chosen weekday, by the Sofia calendar.
 * The hour picker it used to have could never work: the job was never even
 * scheduled, and it compared the hour in UTC.
 */
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

export function sofiaWeekday(now: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Sofia', weekday: 'short' }).format(now)
  return WEEKDAY[name] ?? now.getUTCDay()
}

/** The saved day; 0 is Sunday (it used to be read as „not set“ and became Friday). */
export function reportDay(settings: { report_day?: number | null }): number {
  const d = settings.report_day
  return typeof d === 'number' && d >= 0 && d <= 6 ? d : 5
}

export type WeeklyCheck =
  | { send: true }
  | { send: false; reason: 'no_smtp' | 'no_recipients' | 'wrong_day' }

export function weeklyReportCheck(
  settings: { smtp_host?: string | null; smtp_user?: string | null; recipients?: string[] | null; report_day?: number | null } | null,
  now: Date,
): WeeklyCheck {
  if (!settings?.smtp_host || !settings.smtp_user) return { send: false, reason: 'no_smtp' }
  if (!settings.recipients || settings.recipients.length === 0) return { send: false, reason: 'no_recipients' }
  if (sofiaWeekday(now) !== reportDay(settings)) return { send: false, reason: 'wrong_day' }
  return { send: true }
}
