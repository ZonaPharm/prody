import { describe, it, expect } from 'vitest'
import { RepeatGuard, ScanDetector, isScanCode, keyChar } from './scanner'

const type = (d: ScanDetector, text: string, start: number, gap: number, enterGap = gap) => {
  let t = start
  for (const ch of text) { d.key(ch, t); t += gap }
  return d.key('Enter', t - gap + enterGap)
}

describe('ScanDetector', () => {
  it('returns a code typed at scanner speed', () => {
    expect(type(new ScanDetector(), '5901234123457', 0, 8)).toBe('5901234123457')
  })
  it('ignores a person typing', () => {
    expect(type(new ScanDetector(), '5901234123457', 0, 150)).toBeNull()
  })
  it('ignores a quantity typed fast (too short) and a lone Enter', () => {
    const d = new ScanDetector()
    expect(type(d, '12', 0, 5)).toBeNull()
    expect(d.key('Enter', 500)).toBeNull()
  })
  it('keeps only the fast run at the end', () => {
    const d = new ScanDetector()
    d.key('1', 0)
    d.key('2', 300) // slow: a person
    expect(type(d, '2000000000015', 1000, 10)).toBe('2000000000015')
  })
  it('wants Enter soon after the last key', () => {
    expect(type(new ScanDetector(), '2000000000015', 0, 10, 150)).toBe('2000000000015')
    expect(type(new ScanDetector(), '2000000000015', 0, 10, 900)).toBeNull()
  })
  it('never takes Cyrillic words', () => {
    expect(type(new ScanDetector(), 'крем', 0, 5)).toBeNull()
    expect(type(new ScanDetector(), 'кремчета', 0, 5)).toBeNull()
  })
  it('says when a key starts a new run', () => {
    const d = new ScanDetector()
    expect(d.startsRun(0)).toBe(true)
    d.key('5', 0)
    expect(d.startsRun(10)).toBe(false)
    expect(d.startsRun(300)).toBe(true)
    d.key('Enter', 5)
    expect(d.startsRun(6)).toBe(true)
  })
})

describe('isScanCode', () => {
  it('is printable ASCII without spaces, 6 or more', () => {
    expect(isScanCode('2000000000015')).toBe(true)
    expect(isScanCode('ABC-123')).toBe(true)
    expect(isScanCode('12345')).toBe(false)
    expect(isScanCode('123 456')).toBe(false)
    expect(isScanCode('аспирин')).toBe(false)
  })
})

describe('keyChar', () => {
  it('passes ASCII keys through', () => {
    expect(keyChar('7', 'Digit7')).toBe('7')
    expect(keyChar('A', 'KeyA')).toBe('A')
  })
  it('turns Cyrillic from a Bulgarian layout back into the key position', () => {
    expect(keyChar('а', 'KeyA')).toBe('A')
    expect(keyChar('№', 'Digit3')).toBe('3')
  })
  it('gives null for keys that type nothing', () => {
    expect(keyChar('Shift', 'ShiftLeft')).toBeNull()
    expect(keyChar('ArrowDown', 'ArrowDown')).toBeNull()
  })
})

describe('RepeatGuard', () => {
  it('counts a code held in front of the camera once', () => {
    const g = new RepeatGuard(800)
    expect(g.seen('A', 0)).toBe(true)
    expect(g.seen('A', 300)).toBe(false)
    expect(g.seen('A', 900)).toBe(false)
    expect(g.seen('A', 1500)).toBe(false)
  })
  it('counts the same code again after it was out of sight', () => {
    const g = new RepeatGuard(800)
    g.seen('A', 0)
    expect(g.seen('A', 1000)).toBe(true)
  })
  it('counts another code at once', () => {
    const g = new RepeatGuard(800)
    g.seen('A', 0)
    expect(g.seen('B', 100)).toBe(true)
    expect(g.seen('A', 200)).toBe(true)
  })
})
