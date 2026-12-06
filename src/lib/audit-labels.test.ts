import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ACTION_LABELS, AUTH_LABELS, actionLabel } from './audit-labels'
import { BROWSER_ACTIONS } from './audit-client'

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return sourceFiles(p)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : []
  })
}

/** Every action name written by logAction / logAuth in the code. */
function actionsInCode(): Set<string> {
  const found = new Set<string>()
  for (const file of sourceFiles(join(__dirname, '..'))) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/\blog(?:Action|Auth)\(\{([\s\S]*?)\n?\s*\}\)/g)) {
      const field = /\baction\s*(?::\s*([^,\n]+)|,)/.exec(m[1])
      if (!field || !field[1]) continue // shorthand `action,` is checked by its own route's allow-list
      // In `b.action === 'approve' ? 'leave_approved' : …` the compared value is not an action.
      for (const lit of field[1].matchAll(/(===\s*)?'([a-z_]+)'/g)) if (!lit[1]) found.add(lit[2])
    }
  }
  return found
}

describe('„Логове“ names every action the code writes', () => {
  it('finds the actions at all (the scan works)', () => {
    const actions = actionsInCode()
    expect(actions.has('sale_group')).toBe(true)
    expect(actions.has('leave_approved')).toBe(true)
    expect(actions.size).toBeGreaterThan(60)
  })

  it('has a label for each of them', () => {
    const missing = [...actionsInCode()].filter(a => !ACTION_LABELS[a])
    expect(missing).toEqual([])
  })

  it('has the actions the browser logs through /api/audit-logs', () => {
    expect(Object.keys(BROWSER_ACTIONS).filter(a => !ACTION_LABELS[a])).toEqual([])
  })

  it('has the till operations, whose name is built from the kind', () => {
    for (const kind of ['xreport', 'zreport', 'deposit', 'withdraw', 'duplicate']) {
      expect(ACTION_LABELS[`fiscal_${kind}`]).toBeTruthy()
    }
  })

  it('keeps login and logout apart, and falls back to the raw name', () => {
    expect(Object.keys(AUTH_LABELS)).toEqual(['login', 'logout'])
    expect(actionLabel('something_old')).toBe('something_old')
  })
})
