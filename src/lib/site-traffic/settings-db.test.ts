import { afterEach, describe, expect, it } from 'vitest'
import { loadUmamiCreds, publicUmamiSettings, umamiSettingsSchema, umamiSettingsUpdate } from './settings-db'

const env = { ...process.env }
afterEach(() => { process.env = { ...env } })

const db = (row: unknown, error: unknown = null) => ({
  from: () => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq']) q[m] = () => q
    q.maybeSingle = () => Promise.resolve({ data: row, error })
    return q
  },
})

describe('Umami settings', () => {
  const row = { url: 'https://analytics.test', username: 'viewer', password: 'secret', api_key: null, website_id: 'shop' }

  it('the screen never gets the password or the key', () => {
    const p = publicUmamiSettings({ ...row, api_key: 'umami_x' })
    expect(JSON.stringify(p)).not.toMatch(/secret|umami_x/)
    expect(p).toMatchObject({ url: 'https://analytics.test', username: 'viewer', password_set: true, api_key_set: true, source: 'prody' })
  })

  it('saved settings win; without them, env', async () => {
    process.env.UMAMI_URL = 'https://env.test'
    process.env.UMAMI_API_KEY = 'env_key'
    expect((await loadUmamiCreds(db(row)))?.base).toBe('https://analytics.test')
    expect((await loadUmamiCreds(db(null)))?.apiKey).toBe('env_key')
    // No table yet (migration not run): env.
    expect((await loadUmamiCreds(db(null, { code: '42P01' })))?.base).toBe('https://env.test')
    expect(publicUmamiSettings(null).source).toBe('env')
    delete process.env.UMAMI_URL
    expect(publicUmamiSettings(null).source).toBe('none')
    // Saved but not complete (no password yet) and no complete env either: nothing.
    expect(await loadUmamiCreds(db({ ...row, password: null }))).toBeNull()
  })

  it('an empty password keeps the saved one; clearing is explicit', () => {
    expect(umamiSettingsUpdate(umamiSettingsSchema.parse({ url: 'https://a.bg', username: 'u', password: '' }))).toEqual({ url: 'https://a.bg', username: 'u' })
    expect(umamiSettingsUpdate(umamiSettingsSchema.parse({ password: 'new' }))).toEqual({ password: 'new' })
    expect(umamiSettingsUpdate(umamiSettingsSchema.parse({ clear_password: true, api_key: 'umami_k' }))).toEqual({ password: null, api_key: 'umami_k' })
    expect(umamiSettingsUpdate(umamiSettingsSchema.parse({ website_id: '' }))).toEqual({ website_id: null })
    expect(umamiSettingsSchema.safeParse({ url: 'ftp://x' }).success).toBe(false)
  })
})
