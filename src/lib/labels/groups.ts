/**
 * One print with labels made for different sheets ("21 на лист", "65 на лист"…): the
 * labels go in groups, one group a sheet, printed one after the other, and the page tells
 * which paper to put in the printer in which order.
 */

export type SheetGroup<T> = {
  /** The sheet the group is printed on (a SHEET_PRESETS id), or null: the labels without one, on the sheet chosen on the page. */
  sheet: string | null
  items: T[]
}

/**
 * The items in groups by the sheet their product is made for, in the order the groups
 * first appear. Items without a sheet print on `freeSheet` (the sheet chosen on the
 * page): they join that sheet's group when there is one, otherwise they make their own.
 */
export function groupBySheet<T>(items: T[], sheetOf: (item: T) => string | null, freeSheet: string | null): SheetGroup<T>[] {
  const groups: SheetGroup<T>[] = []
  const byKey = new Map<string | null, SheetGroup<T>>()
  const hasOwn = new Set(items.map(sheetOf).filter((s): s is string => s !== null))
  for (const it of items) {
    const own = sheetOf(it)
    const key = own ?? (freeSheet !== null && hasOwn.has(freeSheet) ? freeSheet : null)
    let g = byKey.get(key)
    if (!g) {
      g = { sheet: key, items: [] }
      byKey.set(key, g)
      groups.push(g)
    }
    g.items.push(it)
  }
  return groups
}

const sheetsWord = (n: number) => `${n} ${n === 1 ? 'лист' : 'листа'}`

/**
 * What to put in the printer, top sheet first (the one printed first):
 * "Отгоре 1 лист „65 на лист“, под него 2 листа „21 на лист“." Empty for one kind of paper.
 */
export function loadInstruction(groups: { name: string; sheets: number }[]): string {
  const used = groups.filter(g => g.sheets > 0)
  if (used.length < 2) return ''
  const parts = used.map((g, i) => `${i === 0 ? 'отгоре' : 'под него'} ${sheetsWord(g.sheets)} „${g.name}“`)
  return `Сложи в принтера: ${parts.join(', ')}.`
}
