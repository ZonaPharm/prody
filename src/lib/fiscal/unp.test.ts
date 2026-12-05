import { describe, expect, it } from 'vitest'
import { addBlock, EMPTY_POOL, formatUnp, parseUnp, poolLeft, takeUnp, type UnpBlock } from './unp'

const block = (from: number, to: number): UnpBlock => ({ device_id: 'd1', serial: 'DT279013', code: '0007', seq_from: from, seq_to: to })

describe('formatUnp / parseUnp', () => {
  it('the Н-18 shape', () => {
    expect(formatUnp('DT279013', '0007', 42)).toBe('DT279013-0007-0000042')
    expect(parseUnp('DT279013-0007-0000042')).toEqual({ serial: 'DT279013', code: '0007', seq: 42 })
  })
  it('refuses bad parts', () => {
    expect(() => formatUnp('dt279013', '0007', 1)).toThrow()
    expect(() => formatUnp('DT279013', '7', 1)).toThrow()
    expect(() => formatUnp('DT279013', '0007', 0)).toThrow()
    expect(parseUnp('DT279013-0007-42')).toBeNull()
  })
})

describe('the pool', () => {
  it('takes numbers in order across blocks and counts what is left', () => {
    let pool = addBlock(addBlock(EMPTY_POOL, block(41, 42)), block(91, 92))
    expect(poolLeft(pool)).toBe(4)
    const got: string[] = []
    for (let i = 0; i < 4; i++) {
      const t = takeUnp(pool)!
      got.push(t.unp)
      pool = t.pool
    }
    expect(got).toEqual(['DT279013-0007-0000041', 'DT279013-0007-0000042', 'DT279013-0007-0000091', 'DT279013-0007-0000092'])
    expect(poolLeft(pool)).toBe(0)
    expect(takeUnp(pool)).toBeNull()
  })
  it('a number taken is never given again, even if the block comes again', () => {
    let pool = addBlock(EMPTY_POOL, block(41, 45))
    pool = takeUnp(pool)!.pool
    pool = addBlock(pool, block(41, 45))
    expect(takeUnp(pool)!.unp).toBe('DT279013-0007-0000042')
  })
  it('a new block after the old ran out', () => {
    let pool = addBlock(EMPTY_POOL, block(1, 1))
    pool = takeUnp(pool)!.pool
    pool = addBlock(pool, block(51, 100))
    expect(takeUnp(pool)!.unp).toBe('DT279013-0007-0000051')
    expect(poolLeft(pool)).toBe(50)
  })
})
