/**
 * УНП — уникален номер на продажба, Наредба Н-18: <device serial>-<seller code>-<7 digits>,
 * e.g. DT279013-0001-0000042. The till must print without internet, so the numbers are
 * handed out in advance, in blocks per seller and device (fiscal_reserve_block), and
 * kept in the browser. This file is the pool: which numbers are there, which are used.
 */

export const UNP_RE = /^[A-Z]{2}[0-9]{6}-[0-9]{4}-[0-9]{7}$/

export function formatUnp(serial: string, code: string, seq: number): string {
  if (!/^[A-Z]{2}[0-9]{6}$/.test(serial)) throw new Error(`Невалиден номер на касовия апарат: ${serial}`)
  if (!/^[0-9]{4}$/.test(code)) throw new Error(`Невалиден код на продавача: ${code}`)
  if (!Number.isInteger(seq) || seq < 1 || seq > 9_999_999) throw new Error(`Невалиден пореден номер: ${seq}`)
  return `${serial}-${code}-${String(seq).padStart(7, '0')}`
}

export function parseUnp(unp: string): { serial: string; code: string; seq: number } | null {
  if (!UNP_RE.test(unp)) return null
  const [serial, code, seq] = unp.split('-')
  return { serial, code, seq: Number(seq) }
}

export interface UnpBlock {
  device_id: string
  serial: string
  code: string
  seq_from: number
  seq_to: number
}

/** The numbers of one seller on one device: the blocks they were given and the next unused one. */
export interface UnpPool {
  blocks: UnpBlock[]
  /** Next sequence number to use; numbers below it are spent (printed or tried). */
  next: number
}

export const EMPTY_POOL: UnpPool = { blocks: [], next: 0 }

/** How many numbers are left. */
export function poolLeft(pool: UnpPool): number {
  return pool.blocks.reduce((n, b) => n + Math.max(0, b.seq_to - Math.max(b.seq_from, pool.next) + 1), 0)
}

/** Adds a block that came from the server (blocks only grow; an old one sent again is ignored). */
export function addBlock(pool: UnpPool, block: UnpBlock): UnpPool {
  if (pool.blocks.some(b => b.seq_from === block.seq_from && b.device_id === block.device_id)) return pool
  const blocks = [...pool.blocks, block].sort((a, b) => a.seq_from - b.seq_from)
  return { blocks, next: pool.next || block.seq_from }
}

/**
 * Takes the next number. A number is spent the moment it is taken, even if the
 * device then fails: a УНП must never be printed on two receipts, and a gap is
 * harmless. Returns null when the pool is empty.
 */
export function takeUnp(pool: UnpPool): { unp: string; pool: UnpPool } | null {
  for (const b of pool.blocks) {
    const seq = Math.max(b.seq_from, pool.next)
    if (seq <= b.seq_to) {
      return { unp: formatUnp(b.serial, b.code, seq), pool: { blocks: dropUsed(pool.blocks, seq + 1), next: seq + 1 } }
    }
  }
  return null
}

/** Fully used blocks are no longer needed. */
function dropUsed(blocks: UnpBlock[], next: number): UnpBlock[] {
  return blocks.filter(b => b.seq_to >= next)
}

/** Ask the server for a new block when fewer than this are left (and the internet is there). */
export const REFILL_BELOW = 20
export const BLOCK_SIZE = 50
