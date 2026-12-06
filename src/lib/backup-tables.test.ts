import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NOT_BACKED_UP, ORDER_BY, TABLES, orderColumns } from './backup-tables'

const MIGRATIONS = join(__dirname, '../../supabase/migrations')

/** Every public table the migrations leave in place, with its primary key columns when declared inline. */
function tablesFromMigrations(): Map<string, string> {
  const created = new Map<string, string>()
  for (const file of readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql') && !f.includes('rollback')).sort()) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8').replace(/--.*$/gm, '')
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?(?:"?public"?\.)?"?([a-z_0-9]+)"?\s*\(/gi)) {
      created.set(m[1].toLowerCase(), file)
    }
    for (const m of sql.matchAll(/drop\s+table\s+(?:if\s+exists\s+)?(?:"?public"?\.)?"?([a-z_0-9]+)"?/gi)) {
      // A drop followed by a create in a later file keeps the table.
      if (created.get(m[1].toLowerCase()) !== undefined && !new RegExp(`create\\s+table[^;]*${m[1]}`, 'i').test(sql)) {
        created.delete(m[1].toLowerCase())
      }
    }
  }
  return created
}

describe('JSON backup table list', () => {
  const fromMigrations = tablesFromMigrations()

  it('finds the tables in the migrations at all', () => {
    expect(fromMigrations.size).toBeGreaterThan(40)
    expect(fromMigrations.has('sales')).toBe(true)
  })

  it('backs up every table a migration creates, or says why not', () => {
    const covered = new Set<string>([...TABLES, ...NOT_BACKED_UP])
    const missing = [...fromMigrations.keys()].filter(t => !covered.has(t)).sort()
    expect(missing, `add these to TABLES in src/lib/backup-tables.ts (or NOT_BACKED_UP)`).toEqual([])
  })

  it('lists no table twice', () => {
    expect(new Set(TABLES).size).toBe(TABLES.length)
  })

  it('pages every table without an id column by its primary key', () => {
    for (const [table, file] of fromMigrations) {
      if (!(TABLES as readonly string[]).includes(table)) continue
      const sql = readFileSync(join(MIGRATIONS, file), 'utf8')
      const body = sql.match(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?(?:"?public"?\\.)?"?${table}"?\\s*\\(([\\s\\S]*?)\\n\\);`, 'i'))?.[1] ?? ''
      const hasId = /^\s*"?id"?\s+/m.test(body)
      if (!hasId) expect(ORDER_BY[table], `${table} has no id column: add it to ORDER_BY`).toBeDefined()
      else expect(orderColumns(table)).toEqual(['id'])
    }
  })
})
