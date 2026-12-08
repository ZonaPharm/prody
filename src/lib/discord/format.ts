import { sofiaDateTime } from '@/lib/date-utils'
import type { AlertRow } from '@/lib/errors/alert-format'
import type { IntegrityReport } from '@/lib/integrity-rules'
import type { FullBackupAssessment } from '@/lib/full-backup-status'
import type { BackupResult } from '@/lib/backup'

/**
 * Discord известия (Настройки → Известия): what each message says. Pure, so it
 * is tested without the network or the database.
 */

/** The ticks in Настройки → Известия. Each alert belongs to one of them. */
export type DiscordKind = 'errors' | 'backup' | 'integrity' | 'daily_ok' | 'ai'

export const DISCORD_KINDS: { kind: DiscordKind; column: `send_${DiscordKind}`; label: string; hint: string; default: boolean }[] = [
  { kind: 'errors', column: 'send_errors', label: 'Нова грешка в приложението', hint: 'Най-много едно съобщение на час, със събраните нови грешки.', default: true },
  { kind: 'backup', column: 'send_backup', label: 'Бекъпът не мина или липсва', hint: 'Също когато нощната задача на приложението изобщо не е тръгнала.', default: true },
  { kind: 'integrity', column: 'send_integrity', label: 'Проверката на данните откри проблем', hint: 'Нощната проверка на наличностите и движенията.', default: true },
  { kind: 'daily_ok', column: 'send_daily_ok', label: 'Сутрин „всичко е наред“', hint: 'Един ред всяка сутрин. Ако не дойде, нещо не е тръгнало.', default: false },
  { kind: 'ai', column: 'send_ai', label: 'AI асистент: въпроси извън ролята', hint: 'Когато някой пита асистента три пъти за 24 часа за неща, които не са за неговата роля.', default: true },
]

export type DiscordTone = 'error' | 'warning' | 'ok' | 'info'

export interface DiscordAlert {
  kind: DiscordKind
  tone: DiscordTone
  title: string
  lines: string[]
  link?: string | null
}

// Same rule as the CHECK on discord_settings.webhook_url. Only Discord's own
// hosts: the server posts to this address, so it must never be anything else.
const WEBHOOK_RE = /^https:\/\/(ptb\.|canary\.)?discord(app)?\.com\/api\/webhooks\/[0-9]{5,30}\/[A-Za-z0-9_-]{20,200}$/

export function isDiscordWebhookUrl(s: unknown): s is string {
  return typeof s === 'string' && WEBHOOK_RE.test(s)
}

/** Shown on the screen instead of the address: the token after the id is the secret. */
export function maskWebhookUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const m = /\/api\/webhooks\/([0-9]+)\//.exec(url)
  if (!m) return '••••'
  const id = m[1]
  return `discord.com/api/webhooks/…${id.slice(-4)}/••••`
}

const COLORS: Record<DiscordTone, number> = {
  error: 0xdc2626,
  warning: 0xd97706,
  ok: 0x059669,
  info: 0x2563eb,
}
const ICONS: Record<DiscordTone, string> = { error: '❌', warning: '⚠️', ok: '✅', info: 'ℹ️' }

const MAX_DESCRIPTION = 3900
const MAX_TITLE = 240

function short(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}

/**
 * Text that came from outside (an error message, a path) as inline code: no
 * markdown, no links that look like ours, one line.
 */
export function code(s: string, max = 300): string {
  const one = short(s.replace(/\s+/g, ' ').trim(), max).replace(/`/g, "'")
  return '`' + (one || ' ') + '`'
}

/**
 * The body Discord's webhook takes. allowed_mentions is empty: an error message
 * that says @everyone must not ping anyone.
 */
export function discordPayload(a: DiscordAlert) {
  let description = a.lines.filter(Boolean).join('\n')
  if (description.length > MAX_DESCRIPTION) description = description.slice(0, MAX_DESCRIPTION - 1) + '…'
  const embed: Record<string, unknown> = {
    title: short(`${ICONS[a.tone]} ${a.title}`, MAX_TITLE),
    color: COLORS[a.tone],
  }
  if (description) embed.description = description
  if (a.link) embed.url = a.link
  return {
    username: 'Prody',
    allowed_mentions: { parse: [] as string[] },
    embeds: [embed],
  }
}

function siteLink(siteUrl: string | undefined | null, path: string): string | null {
  if (!siteUrl) return null
  try {
    const u = new URL(siteUrl)
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return `${siteUrl.replace(/\/+$/, '')}${path}`
  } catch {
    return null
  }
}

const MAX_LISTED = 10

/** New app errors, the same ones the e-mail lists. */
export function errorsAlert(rows: AlertRow[], siteUrl?: string | null): DiscordAlert {
  const lines = rows.slice(0, MAX_LISTED).map(r => {
    const where = [r.source === 'browser' ? 'браузър' : 'сървър', r.path ? code(r.path, 80) : null, r.user_name ? short(r.user_name, 60) : null]
      .filter(Boolean).join(' · ')
    const times = r.count > 1 ? `${r.count} пъти, последно ${sofiaDateTime(r.last_seen)}` : sofiaDateTime(r.first_seen)
    return `• ${code(r.message, 220)}\n  ${where} · ${times}`
  })
  if (rows.length > MAX_LISTED) lines.push(`… и още ${rows.length - MAX_LISTED}.`)
  lines.push('', 'Следващо съобщение за грешки идва най-рано след час.')
  return {
    kind: 'errors',
    tone: 'error',
    title: rows.length === 1 ? 'Prody: нова грешка' : `Prody: ${rows.length} нови грешки`,
    lines,
    link: siteLink(siteUrl, '/settings?tab=errors'),
  }
}

/** The nightly data check found an error (warnings ride only in the morning e-mail). */
export function integrityAlert(report: IntegrityReport, siteUrl?: string | null): DiscordAlert {
  const errors = report.findings.filter(f => f.severity === 'error')
  const lines: string[] = []
  for (const f of errors.slice(0, 5)) {
    lines.push(`**${short(f.title, 200)}**`)
    for (const d of f.detail.slice(0, 5)) lines.push(`• ${short(d, 200)}`)
    if (f.detail.length > 5) lines.push(`• … и още ${f.detail.length - 5}`)
  }
  if (errors.length > 5) lines.push(`… и още ${errors.length - 5} проблема.`)
  lines.push('', 'Нищо не е променено автоматично. Проверката само чете.')
  return {
    kind: 'integrity',
    tone: 'error',
    title: `Проверката на данните откри ${errors.length} ${errors.length === 1 ? 'проблем' : 'проблема'}`,
    lines,
    link: siteLink(siteUrl, '/inventory'),
  }
}

/** The full backup (GitHub Action) is missing or has a note. */
export function fullBackupAlert(a: FullBackupAssessment, siteUrl?: string | null): DiscordAlert {
  const lines = [a.message]
  if (a.latest?.error) lines.push(`Причина: ${code(a.latest.error, 400)}`)
  if (a.latest?.run_url) lines.push(`[Отвори пускането в GitHub](${a.latest.run_url})`)
  lines.push('', 'Пускане на ръка: GitHub → ZonaPharm/prody → Actions → „Пълен бекъп на базата“ → Run workflow.')
  return {
    kind: 'backup',
    tone: a.level === 'failed' ? 'error' : 'warning',
    title: a.level === 'failed' ? 'Няма пълен бекъп от последната нощ' : 'Пълният бекъп има бележка',
    lines,
    link: siteLink(siteUrl, '/settings?tab=backup'),
  }
}

/** The app's own nightly JSON backup did not work. */
export function appBackupAlert(result: BackupResult, siteUrl?: string | null): DiscordAlert {
  const what = result.status === 'partial' ? 'Нощният бекъп на приложението мина частично' : 'Нощният бекъп на приложението не мина'
  const lines = [`Причина: ${code(result.error || 'неизвестна', 400)}`]
  if (result.details) lines.push(`Детайли: ${code(result.details, 400)}`)
  return { kind: 'backup', tone: result.status === 'partial' ? 'warning' : 'error', title: what, lines, link: siteLink(siteUrl, '/settings?tab=backup') }
}

/** One line every morning, so that silence itself means something is wrong. */
export function dailyOkAlert(input: {
  fullBackup: FullBackupAssessment
  appBackup: BackupResult
  integrity: IntegrityReport
  openErrors: number | null
}, siteUrl?: string | null): DiscordAlert {
  const { fullBackup, appBackup, integrity, openErrors } = input
  const allOk = fullBackup.level === 'ok' && appBackup.status === 'ok' && integrity.ok
  const lines = [
    `${fullBackup.level === 'ok' ? '✅' : fullBackup.level === 'warning' ? '⚠️' : '❌'} Пълен бекъп: ${fullBackup.message}`,
    `${appBackup.status === 'ok' ? '✅' : '❌'} Бекъп на приложението: ${appBackup.status === 'ok' ? `${appBackup.tables ?? '?'} таблици, ${appBackup.rows ?? '?'} реда` : 'не мина'}`,
    `${integrity.ok ? '✅' : '❌'} Проверка на данните: ${integrity.ok
      ? `наред (${integrity.stats.products} продукта, ${integrity.stats.salesChecked} продажби)`
      : `${integrity.findings.filter(f => f.severity === 'error').length} проблема`}`,
  ]
  if (openErrors !== null) lines.push(`${openErrors === 0 ? '✅' : 'ℹ️'} Неоправени грешки: ${openErrors}`)
  return {
    kind: 'daily_ok',
    tone: allOk ? 'ok' : 'warning',
    title: allOk ? 'Prody: нощната проверка мина, всичко е наред' : 'Prody: нощната проверка мина, има бележки',
    lines,
    link: siteLink(siteUrl, '/settings?tab=errors'),
  }
}

export function testAlert(by: string): DiscordAlert {
  return {
    kind: 'daily_ok',
    tone: 'info',
    title: 'Prody: проба',
    lines: [`Това е проба от Настройки → Известия (${short(by, 80)}). Известията ще идват тук.`],
  }
}
