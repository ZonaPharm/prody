import { beforeEach, describe, expect, it, vi } from 'vitest'

const logAction = vi.fn(async (_e: unknown) => {})
vi.mock('@/lib/audit', () => ({ logAction: (e: unknown) => logAction(e) }))
const post = vi.fn(async (..._a: unknown[]) => {})
vi.mock('@/lib/discord/send', () => ({
  loadDiscordSettings: async () => ({ webhook_url: 'https://discord.example/hook' }),
  discordWants: () => true,
  postToDiscord: (...a: unknown[]) => post(...a),
}))

import { ALERT_FROM, recordOutOfScope } from './guard'

function ctx(count: number) {
  const db = { from: () => { const b: any = { select: () => b, eq: () => b, gte: () => Promise.resolve({ count }) }; return b } }
  return { db, names: async () => ({ store: () => null, person: () => null }), who: { userId: 'u1', name: 'Ани', roles: ['seller'], storeId: 's' } } as any
}

beforeEach(() => { logAction.mockClear(); post.mockClear() })

describe('recordOutOfScope', () => {
  it('every attempt goes to the activity log with who and what', async () => {
    await recordOutOfScope(ctx(1), 'продажбите на Мария', 'declined')
    expect(logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'ai_out_of_scope', userId: 'u1', userName: 'Ани' }))
    expect(post).not.toHaveBeenCalled()
  })
  it(`the ${ALERT_FROM}rd one in 24 hours goes to Discord, once`, async () => {
    await recordOutOfScope(ctx(ALERT_FROM), 'оборот на веригата', 'tool')
    expect(post).toHaveBeenCalledTimes(1)
    await recordOutOfScope(ctx(ALERT_FROM + 1), 'пак', 'tool')
    expect(post).toHaveBeenCalledTimes(1)
  })
  it('nothing without a person', async () => {
    expect(await recordOutOfScope({ ...ctx(5), who: undefined }, 'x', 'tool')).toBe(0)
    expect(logAction).not.toHaveBeenCalled()
  })
})
