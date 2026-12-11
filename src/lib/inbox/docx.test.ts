import { describe, expect, it } from 'vitest'
import { Document, Footer, Header, Packer, Paragraph, Table, TableCell, TableRow, TextRun } from 'docx'
import { docxText, wordXmlText } from './docx'
import { answerProblem, fileKind, parseAnswer, storedKind, unreadableText } from './read'
import { readDocSchema } from './types'

const cell = (t: string) => new TableCell({ children: [new Paragraph(t)] })

describe('Word files', () => {
  it('reads paragraphs, table rows (cells joined by |), header and footer', async () => {
    const d = new Document({
      sections: [{
        headers: { default: new Header({ children: [new Paragraph('Фарма Х ЕООД, ЕИК 203456789')] }) },
        footers: { default: new Footer({ children: [new Paragraph('Стр. 1')] }) },
        children: [
          new Paragraph({ children: [new TextRun('Възлагателно писмо № 12 '), new TextRun({ text: 'от 31.03.2026', bold: true })] }),
          new Table({ rows: [
            new TableRow({ children: [cell('Артикул'), cell('Количество'), cell('Цена')] }),
            new TableRow({ children: [cell('Витамин C 500 mg & цинк'), cell('2'), cell('10,00')] }),
          ] }),
          new Paragraph('Общо: 20,00 лв.'),
        ],
      }],
    })
    const buf = await Packer.toBuffer(d)
    const text = await docxText(new Uint8Array(buf))
    expect(text).toContain('Фарма Х ЕООД, ЕИК 203456789')
    expect(text).toContain('Възлагателно писмо № 12 от 31.03.2026')
    expect(text).toContain('Артикул | Количество | Цена')
    expect(text).toContain('Витамин C 500 mg & цинк | 2 | 10,00')
    expect(text).toContain('Общо: 20,00 лв.')
    expect(text.indexOf('Фарма Х')).toBeLessThan(text.indexOf('Възлагателно'))
    expect(text.trim().endsWith('Стр. 1')).toBe(true)
  })

  it('keeps tabs and entities, ignores property tags', () => {
    const xml = '<w:document><w:body><w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="1"/></w:tabs></w:pPr><w:r><w:t>Код</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve">A&amp;B &#1040;</w:t></w:r></w:p></w:body></w:document>'
    expect(wordXmlText(xml)).toBe('Код A&B А')
  })

  it('a file that is not Word is refused', async () => {
    await expect(docxText(new Uint8Array([1, 2, 3]))).rejects.toThrow()
  })

  it('kinds: .docx is read, .doc is not, Word is stored as other', () => {
    expect(fileKind('писмо.docx', 'application/octet-stream')).toBe('word')
    expect(fileKind('x', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe('word')
    expect(fileKind('old.doc', 'application/msword')).toBe('other')
    expect(storedKind('word')).toBe('other')
    expect(storedKind('pdf')).toBe('pdf')
    expect(unreadableText('old.doc')).toMatch(/\.doc/)
    expect(unreadableText('a.zip')).toMatch(/Word \.docx/)
  })
})

describe('AI answers', () => {
  it('null parts are taken as missing, not as a broken answer', () => {
    const d = readDocSchema.parse({ kind: 'handover', number: '5', supplier: null, buyer: null, totals: null, lines: null })
    expect(d.supplier).toEqual({ name: null, eik: null, vat_number: null })
    expect(d.totals.gross).toBeNull()
    expect(d.lines).toEqual([])
  })

  it('empty line entries are dropped and more than 500 lines are cut', () => {
    const lines = [null, { name: 'A', quantity: 1 }, ...Array.from({ length: 600 }, (_, i) => ({ name: `L${i}` }))]
    const d = readDocSchema.parse({ kind: 'invoice', lines })
    expect(d.lines.length).toBe(500)
    expect(d.lines[0].name).toBe('A')
  })

  it('says why an answer could not be used', () => {
    expect(answerProblem('{"kind":"x"', 'length')).toMatch(/прекъснат/)
    expect(answerProblem('   ', 'stop')).toMatch(/празен/)
    expect(answerProblem('няма', 'stop')).toMatch(/не върна данни/)
    expect(answerProblem('{"kind": }', 'stop')).toMatch(/повреден/)
    expect(answerProblem('{"kind":"invoice","lines":"много"}', 'stop')).toMatch(/непълни данни \(lines\)/)
    expect(answerProblem('{"kind":"invoice"}', 'stop')).toBe('')
    expect(parseAnswer('{"kind":"invoice","supplier":null}')?.kind).toBe('invoice')
  })
})
