import { describe, it, expect } from 'vitest'
import {
  DISCORD_KINDS, code, dailyOkAlert, discordPayload, errorsAlert, fullBackupAlert,
  integrityAlert, isDiscordWebhookUrl, maskWebhookUrl, appBackupAlert,
} from './format'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const GOOD = 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz_-0123456789'

describe('webhook address', () => {
  it('takes Discord webhooks only', () => {
    expect(isDiscordWebhookUrl(GOOD)).toBe(true)
    expect(isDiscordWebhookUrl(GOOD.replace('discord.com', 'discordapp.com'))).toBe(true)
    expect(isDiscordWebhookUrl(GOOD.replace('discord.com', 'ptb.discord.com'))).toBe(true)
    expect(isDiscordWebhookUrl(GOOD.replace('https:', 'http:'))).toBe(false)
    expect(isDiscordWebhookUrl(GOOD.replace('discord.com', 'discord.com.evil.io'))).toBe(false)
    expect(isDiscordWebhookUrl('https://evil.io/?https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz')).toBe(false)
    expect(isDiscordWebhookUrl(GOOD + '/../x')).toBe(false)
    expect(isDiscordWebhookUrl(null)).toBe(false)
  })

  it('is the same rule as the CHECK in the migration', () => {
    const sql = ['20261219_discord_alerts.sql', '20261230_ai_assistant_roles.sql']
      .map(f => readFileSync(join(__dirname, '../../../supabase/migrations', f), 'utf8')).join('\n')
    expect(sql).toContain(`'^https://(ptb\\.|canary\\.)?discord(app)?\\.com/api/webhooks/[0-9]{5,30}/[A-Za-z0-9_-]{20,200}$'`)
  })

  it('never shows the token', () => {
    const m = maskWebhookUrl(GOOD)!
    expect(m).not.toContain('AbCdEf')
    expect(m).toContain('5678')
    expect(maskWebhookUrl(null)).toBeNull()
  })
})

describe('message body', () => {
  it('pings nobody, even when an error says @everyone', () => {
    const p = discordPayload(errorsAlert([{
      source: 'browser', kind: 'window', message: '@everyone `rm -rf` <@123>', path: '/pos', user_name: 'Иван',
      count: 1, first_seen: '2026-12-06T10:00:00Z', last_seen: '2026-12-06T10:00:00Z',
    }], 'https://prody.example'))
    expect(p.allowed_mentions).toEqual({ parse: [] })
    const e = p.embeds[0] as any
    expect(e.description).toContain("`@everyone 'rm -rf' <@123>`")
    expect(e.url).toBe('https://prody.example/settings?tab=errors')
    expect(e.title).toContain('нова грешка')
  })

  it('stays within Discord limits', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      source: 'server' as const, kind: 'route', message: 'x'.repeat(5000) + i, path: '/api/' + 'p'.repeat(500), user_name: null,
      count: 3, first_seen: '2026-12-06T10:00:00Z', last_seen: '2026-12-06T11:00:00Z',
    }))
    const e = discordPayload(errorsAlert(rows)).embeds[0] as any
    expect(e.description.length).toBeLessThanOrEqual(4096)
    expect(e.title.length).toBeLessThanOrEqual(256)
    expect(e.description).toContain('и още 40')
    expect(e.url).toBeUndefined()
  })

  it('code() keeps one line and no backticks', () => {
    expect(code('a\n`b`\tc')).toBe("`a 'b' c`")
    expect(code('')).toBe('` `')
  })
})

describe('alerts', () => {
  const integrityBad = {
    ok: false,
    findings: [
      { check: 'stock', severity: 'error' as const, title: 'Наличността не съвпада', detail: ['A', 'B'] },
      { check: 'x', severity: 'warning' as const, title: 'Само бележка', detail: [] },
    ],
    stats: { products: 10, batches: 20, salesChecked: 30 },
  }
  const fullOk = { level: 'ok' as const, message: 'Добър бекъп от 02:37.', lastGood: null, latest: null }

  it('data check lists the errors, not the warnings', () => {
    const a = integrityAlert(integrityBad)
    expect(a.kind).toBe('integrity')
    expect(a.title).toBe('Проверката на данните откри 1 проблем')
    expect(a.lines.join('\n')).toContain('Наличността не съвпада')
    expect(a.lines.join('\n')).not.toContain('Само бележка')
  })

  it('backup alerts are of kind backup', () => {
    expect(fullBackupAlert({ level: 'failed', message: 'Няма бекъп', lastGood: null, latest: null }).kind).toBe('backup')
    expect(fullBackupAlert({ level: 'failed', message: 'Няма бекъп', lastGood: null, latest: null }).tone).toBe('error')
    expect(appBackupAlert({ status: 'error', error: 'Upload failed' }).kind).toBe('backup')
  })

  it('daily line says all is well only when it is', () => {
    const ok = dailyOkAlert({ fullBackup: fullOk, appBackup: { status: 'ok', tables: 60, rows: 1000 }, integrity: { ...integrityBad, ok: true, findings: [] }, openErrors: 0 })
    expect(ok.tone).toBe('ok')
    expect(ok.title).toContain('всичко е наред')
    const bad = dailyOkAlert({ fullBackup: fullOk, appBackup: { status: 'ok' }, integrity: integrityBad, openErrors: 2 })
    expect(bad.tone).toBe('warning')
    expect(bad.lines.join('\n')).toContain('Неоправени грешки: 2')
  })

  it('every kind has a tick, and only the daily line is off by default', () => {
    expect(DISCORD_KINDS.map(k => k.kind)).toEqual(['errors', 'backup', 'integrity', 'daily_ok', 'ai'])
    expect(DISCORD_KINDS.filter(k => !k.default).map(k => k.kind)).toEqual(['daily_ok'])
    const sql = ['20261219_discord_alerts.sql', '20261230_ai_assistant_roles.sql']
      .map(f => readFileSync(join(__dirname, '../../../supabase/migrations', f), 'utf8')).join('\n')
    for (const k of DISCORD_KINDS) expect(sql).toMatch(new RegExp(`${k.column}\\s+boolean NOT NULL DEFAULT ${k.default}`))
  })
})
