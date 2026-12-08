import { afterEach, describe, expect, it, vi } from 'vitest'
import { afterDispatch, dispatchFullBackup, shouldDispatch } from './full-backup-dispatch'
import { needsFullBackupAlert, type FullBackupAssessment } from './full-backup-status'

const missing: FullBackupAssessment = { level: 'failed', message: 'Няма пълен бекъп от последната нощ.', lastGood: null, latest: null }

afterEach(() => vi.unstubAllGlobals())

describe('starting the full backup from the app', () => {
  it('starts only when the night is missing', () => {
    expect(shouldDispatch(missing)).toBe(true)
    expect(shouldDispatch({ ...missing, level: 'warning' })).toBe(false)
    expect(shouldDispatch({ ...missing, level: 'ok' })).toBe(false)
    expect(shouldDispatch({ ...missing, level: 'not_set_up' })).toBe(false)
  })

  it('tries nothing without a token', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await dispatchFullBackup('')).toEqual({ ok: false, reason: 'no_token' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('asks GitHub to run the workflow on main', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await dispatchFullBackup('tok')).toEqual({ ok: true })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.github.com/repos/ZonaPharm/prody/actions/workflows/full-backup.yml/dispatches')
    expect(init.method).toBe('POST')
    expect(init.headers.Authorization).toBe('Bearer tok')
    expect(JSON.parse(init.body)).toEqual({ ref: 'main' })
  })

  it('reports GitHub refusing, never throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('no', { status: 403 })))
    expect(await dispatchFullBackup('tok')).toEqual({ ok: false, reason: 'failed', error: 'GitHub отговори 403' })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('timeout')))
    expect(await dispatchFullBackup('tok')).toEqual({ ok: false, reason: 'failed', error: 'timeout' })
  })

  it('no alert once started; the usual alert with the reason when it could not start', () => {
    const started = afterDispatch(missing, { ok: true })
    expect(needsFullBackupAlert(started)).toBe(false)
    expect(started.message).toContain('приложението го стартира')
    const refused = afterDispatch(missing, { ok: false, reason: 'failed', error: 'GitHub отговори 403' })
    expect(needsFullBackupAlert(refused)).toBe(true)
    expect(refused.message).toContain('403')
    expect(afterDispatch(missing, { ok: false, reason: 'no_token' })).toBe(missing)
  })
})
