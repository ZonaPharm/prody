import { describe, expect, it, vi } from 'vitest'
// The Cloudflare Worker that starts the nightly full backup (cloudflare/backup-trigger).
import { MAX_ATTEMPTS, check, decide, tonight } from '../../cloudflare/backup-trigger/worker.js'

const NOW = new Date('2026-12-12T00:45:00Z')
const run = (created_at: string, status: string, conclusion: string | null) => ({ created_at, status, conclusion })

describe('tonight', () => {
  it('is 00:00 UTC of the same day', () => {
    expect(tonight(NOW).day).toBe('2026-12-12')
    expect(tonight(new Date('2026-12-12T23:59:59Z')).day).toBe('2026-12-12')
  })
})

describe('decide', () => {
  it('starts when tonight has no run', () => {
    expect(decide([], NOW).action).toBe('start')
  })

  it("ignores yesterday's runs, even successful or late ones", () => {
    const runs = [run('2026-12-11T15:44:36Z', 'completed', 'success'), run('2026-12-11T20:28:09Z', 'in_progress', null)]
    expect(decide(runs, NOW).action).toBe('start')
  })

  it('waits while tonight has a queued or running run', () => {
    expect(decide([run('2026-12-12T00:37:10Z', 'queued', null)], NOW).action).toBe('wait')
    expect(decide([run('2026-12-12T00:40:00Z', 'in_progress', null)], NOW).action).toBe('wait')
  })

  it('is done when tonight has a successful run', () => {
    const runs = [run('2026-12-12T00:45:05Z', 'completed', 'failure'), run('2026-12-12T01:45:04Z', 'completed', 'success')]
    expect(decide(runs, new Date('2026-12-12T02:45:00Z')).action).toBe('done')
  })

  it('tries again after a failure, up to the limit', () => {
    const one = [run('2026-12-12T00:45:05Z', 'completed', 'failure')]
    expect(decide(one, new Date('2026-12-12T01:45:00Z')).action).toBe('start')
    const many = Array.from({ length: MAX_ATTEMPTS }, (_, i) => run(`2026-12-12T0${i}:45:05Z`, 'completed', i ? 'cancelled' : 'failure'))
    expect(decide(many, new Date('2026-12-12T05:45:00Z')).action).toBe('give_up')
  })
})

function response(status: number, body?: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response
}

describe('check', () => {
  it('does nothing without the token', async () => {
    const f = vi.fn()
    expect((await check({}, NOW, f)).action).toBe('none')
    expect(f).not.toHaveBeenCalled()
  })

  it('also takes the token under the name first saved in Cloudflare (GITHIB_…)', async () => {
    const f = vi.fn().mockResolvedValueOnce(response(200, { workflow_runs: [run('2026-12-12T00:38:00Z', 'completed', 'success')] }))
    expect((await check({ GITHIB_ACTIONS_TOKEN: 'x' }, NOW, f)).action).toBe('done')
    expect(f.mock.calls[0][1].headers.Authorization).toBe('Bearer x')
  })

  it("reads tonight's runs and starts the workflow on main", async () => {
    const f = vi.fn().mockResolvedValueOnce(response(200, { workflow_runs: [] })).mockResolvedValueOnce(response(204))
    const r = await check({ GITHUB_ACTIONS_TOKEN: 't' }, NOW, f)
    expect(r.action).toBe('started')
    const [listUrl, listInit] = f.mock.calls[0]
    expect(listUrl).toBe(
      'https://api.github.com/repos/ZonaPharm/prody/actions/workflows/full-backup.yml/runs?per_page=50&created=%3E%3D2026-12-12',
    )
    expect(listInit.headers.Authorization).toBe('Bearer t')
    expect(listInit.headers['User-Agent']).toBeTruthy()
    const [url, init] = f.mock.calls[1]
    expect(url).toBe('https://api.github.com/repos/ZonaPharm/prody/actions/workflows/full-backup.yml/dispatches')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ ref: 'main' })
  })

  it('does not start when tonight is already done', async () => {
    const f = vi.fn().mockResolvedValueOnce(response(200, { workflow_runs: [run('2026-12-12T00:38:00Z', 'completed', 'success')] }))
    expect((await check({ GITHUB_ACTIONS_TOKEN: 't' }, NOW, f)).action).toBe('done')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('reports a rejected token or a network error instead of throwing', async () => {
    const bad = vi.fn().mockResolvedValueOnce(response(401))
    expect(await check({ GITHUB_ACTIONS_TOKEN: 't' }, NOW, bad)).toMatchObject({ action: 'error' })
    const forbidden = { ...response(403), text: async () => '{"message":"Resource not accessible by personal access token"}' } as Response
    const refused = vi.fn().mockResolvedValueOnce(response(200, { workflow_runs: [] })).mockResolvedValueOnce(forbidden)
    const r = await check({ GITHUB_ACTIONS_TOKEN: 't' }, NOW, refused)
    expect(r.action).toBe('error')
    expect(r.reason).toContain('Resource not accessible by personal access token')
    const down = vi.fn().mockRejectedValueOnce(new Error('timeout'))
    expect(await check({ GITHUB_ACTIONS_TOKEN: 't' }, NOW, down)).toMatchObject({ action: 'error', reason: 'timeout' })
  })
})
