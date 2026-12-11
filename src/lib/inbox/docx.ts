/**
 * Text out of a Word file (.docx): paragraphs as lines and every table row as
 * one line with its cells joined by " | ", so the AI sees the columns of an
 * invoice table. Headers and footers come first (the supplier's name and ЕИК
 * often sit there). Old .doc files are not Word XML and are not read.
 */
import JSZip from 'jszip'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** One part of the file (word/document.xml, a header…) as plain lines. */
export function wordXmlText(xml: string): string {
  const lines: string[] = []
  const rows: string[][] = []
  const cells: string[][] = []
  let para = ''
  let inText = false
  const tag = /<(\/?)w:(tbl|tr|tc|p|t|tab|br|cr)(?=[\s/>])[^>]*?(\/?)>|([^<]+)|<[^>]*>/g
  let m: RegExpExecArray | null
  while ((m = tag.exec(xml))) {
    const [, close, name, selfClose, txt] = m
    if (txt !== undefined) {
      if (inText) para += decode(txt)
      continue
    }
    if (!name) continue
    if (name === 't') {
      if (selfClose) continue
      inText = !close
    } else if (name === 'tab') {
      if (!close) para += '\t'
    } else if (name === 'br' || name === 'cr') {
      if (!close) para += ' '
    } else if (name === 'p') {
      if (!close && !selfClose) para = ''
      else if (close) {
        const t = para.replace(/\s+/g, ' ').trim()
        if (cells.length) { if (t) cells[cells.length - 1].push(t) }
        else lines.push(t)
        para = ''
      }
    } else if (name === 'tc') {
      if (!close) cells.push([])
      else {
        const c = cells.pop() ?? []
        rows[rows.length - 1]?.push(c.join(' / '))
      }
    } else if (name === 'tr') {
      if (!close) rows.push([])
      else {
        const r = rows.pop() ?? []
        const line = r.join(' | ').trim()
        if (!line.replace(/[|\s]/g, '')) continue
        // A table inside a cell stays in that cell.
        if (cells.length) cells[cells.length - 1].push(line)
        else lines.push(line)
      }
    } else if (name === 'tbl') {
      if (close && !cells.length) lines.push('')
    }
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export async function docxText(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes)
  const main = zip.file('word/document.xml')
  if (!main) throw new Error('not a docx')
  const parts = Object.keys(zip.files)
    .filter(n => /^word\/(header|footer)\d*\.xml$/.test(n))
    .sort()
  const head: string[] = []
  for (const n of parts.filter(n => n.includes('header'))) head.push(wordXmlText(await zip.file(n)!.async('string')))
  const body = wordXmlText(await main.async('string'))
  const foot: string[] = []
  for (const n of parts.filter(n => n.includes('footer'))) foot.push(wordXmlText(await zip.file(n)!.async('string')))
  const uniq = (a: string[]) => [...new Set(a.filter(Boolean))]
  return [...uniq(head), body, ...uniq(foot)].filter(Boolean).join('\n\n')
}
