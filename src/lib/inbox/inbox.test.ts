import { describe, expect, it } from 'vitest'
import { badLineMath, documentChecks, documentVatRate, unitCostWithVat, worstLevel } from './checks'
import { readUblXml } from './xml'
import { cleanEik, docKey, normalizeDocNumber, readDocSchema, type MatchResult, type ReadDoc } from './types'
import { parseAnswer, fileKind, isScan, hintsText } from './read'
import { mergeLines } from './to-delivery'
import { inboxSettingsSchema, inboxSettingsUpdate, mergeSkipped, publicInboxSettings } from './settings'
import { skipAttachment } from './service'
import { normName, orderNumberOf, similarity } from './match'

const doc = (over: Partial<ReadDoc> = {}): ReadDoc => readDocSchema.parse({
  kind: 'invoice', number: '0000012345', date: '2026-12-10',
  supplier: { name: 'Фарма Х ЕООД', eik: '123456789' },
  totals: { net: 30, vat: 6, gross: 36 },
  lines: [
    { name: 'Витамин C 500 mg x 30', quantity: 2, unit_price: 10, vat_rate: 20, line_total: 20 },
    { name: 'Чай лайка 20 бр.', quantity: 4, unit_price: 2.5, vat_rate: 20, line_total: 10 },
  ],
  ...over,
})

const match = (over: Partial<MatchResult> = {}): MatchResult => ({
  supplier: { id: 's1', name: 'Фарма Х', eik: '123456789', by: 'eik' },
  order: null,
  lines: [
    { index: 0, product_id: 'p1', product_name: 'Витамин C', match: 'barcode', candidates: [], last_cost: 12, unit_cost: 12, ordered_qty: null },
    { index: 1, product_id: 'p2', product_name: 'Чай', match: 'link', candidates: [], last_cost: 3, unit_cost: 3, ordered_qty: null },
  ],
  missing_from_doc: [],
  duplicate_of: null,
  ...over,
})

describe('readDocSchema', () => {
  it('forgives numbers written as text and unknown kinds', () => {
    const d = readDocSchema.parse({ kind: 'bill', totals: { net: '1 234,50' }, lines: [{ name: 'X', quantity: '3', unit_price: '2,5' }] })
    expect(d.kind).toBe('other')
    expect(d.totals.net).toBe(1234.5)
    expect(d.lines[0]).toMatchObject({ quantity: 3, unit_price: 2.5, barcode: null })
  })
})

describe('checks', () => {
  it('all fine: lines add up, supplier by ЕИК, products found', () => {
    const c = documentChecks(doc(), match())
    expect(worstLevel(c)).toBe('warn') // no order (ПР) for this supplier
    expect(c.find(x => x.key === 'sum')?.level).toBe('ok')
    expect(c.find(x => x.key === 'supplier')?.level).toBe('ok')
    expect(c.find(x => x.key === 'products')?.level).toBe('ok')
  })

  it('a missing line shows as a sum that does not add up', () => {
    const c = documentChecks(doc({ totals: { net: 40, vat: 8, gross: 48 } }), match())
    expect(c.find(x => x.key === 'sum')).toMatchObject({ level: 'bad' })
  })

  it('net + VAT must be gross', () => {
    const c = documentChecks(doc({ totals: { net: 30, vat: 6, gross: 40 } }), match())
    expect(c.find(x => x.key === 'vat')?.level).toBe('bad')
  })

  it('quantity × price against the line value', () => {
    const d = doc()
    d.lines[0].line_total = 25
    expect(badLineMath(d)).toEqual([0])
  })

  it('unknown supplier and a different ЕИК are red', () => {
    expect(documentChecks(doc(), match({ supplier: null })).find(x => x.key === 'supplier')?.level).toBe('bad')
    const other = match({ supplier: { id: 's1', name: 'Фарма Х', eik: '999999999', by: 'name' } })
    expect(documentChecks(doc(), other).find(x => x.key === 'supplier')?.level).toBe('bad')
  })

  it('a guess by name is amber, no product is red', () => {
    const m = match()
    m.lines[0].match = 'name'
    m.lines[1].product_id = null
    const c = documentChecks(doc(), m)
    expect(c.find(x => x.key === 'guessed')?.level).toBe('warn')
    expect(c.find(x => x.key === 'products')?.level).toBe('bad')
  })

  it('quantities against the order', () => {
    const m = match({ order: { id: 'o1', number: 12, status: 'sent', delivery_id: null, overlap: 2 } })
    m.lines[0].ordered_qty = 2
    m.lines[1].ordered_qty = 4
    expect(documentChecks(doc(), m).find(x => x.key === 'order')?.level).toBe('ok')
    m.lines[1].ordered_qty = 5
    expect(documentChecks(doc(), m).find(x => x.key === 'order')).toMatchObject({ level: 'warn' })
  })

  it('price more than 15 % off the last delivery, and duplicates', () => {
    const m = match({ duplicate_of: { kind: 'inbox', id: 'd', label: 'x' } })
    m.lines[0].last_cost = 9
    const c = documentChecks(doc(), m)
    expect(c.find(x => x.key === 'price')?.level).toBe('warn')
    expect(c.find(x => x.key === 'duplicate')?.level).toBe('bad')
  })

  it('price with VAT from the line, the document rate or a printed price with VAT', () => {
    const d = doc()
    expect(unitCostWithVat(d.lines[0])).toBe(12)
    expect(unitCostWithVat({ ...d.lines[0], vat_rate: null }, documentVatRate(d))).toBe(12)
    expect(unitCostWithVat({ ...d.lines[0], unit_price_vat: 11.99 })).toBe(11.99)
    expect(unitCostWithVat({ ...d.lines[0], vat_rate: null })).toBeNull()
  })
})

describe('XML e-invoice', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>0000001234</cbc:ID>
  <cbc:IssueDate>2026-12-09</cbc:IssueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cac:OrderReference><cbc:ID>ПР-000042</cbc:ID></cac:OrderReference>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyTaxScheme><cbc:CompanyID>BG123456789</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Фарма Х ЕООД</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">6.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="EUR">30.00</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">36.00</cbc:TaxInclusiveAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine>
    <cbc:InvoicedQuantity unitCode="H87">2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">20.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Витамин C 500 mg x 30</cbc:Name>
      <cac:SellersItemIdentification><cbc:ID>VC500</cbc:ID></cac:SellersItemIdentification>
      <cac:StandardItemIdentification><cbc:ID schemeID="0160">3800123456789</cbc:ID></cac:StandardItemIdentification>
      <cac:ClassifiedTaxCategory><cbc:Percent>20</cbc:Percent></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">10.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:InvoicedQuantity unitCode="H87">4</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">10.00</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>Чай лайка</cbc:Name><cac:ClassifiedTaxCategory><cbc:Percent>20</cbc:Percent></cac:ClassifiedTaxCategory></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">2.50</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`

  it('reads a UBL invoice exactly', () => {
    const d = readUblXml(xml)!
    expect(d).toMatchObject({ kind: 'invoice', number: '0000001234', date: '2026-12-09', currency: 'EUR', order_ref: 'ПР-000042' })
    expect(d.supplier).toMatchObject({ name: 'Фарма Х ЕООД', eik: '123456789' })
    expect(d.totals).toEqual({ net: 30, vat: 6, gross: 36 })
    expect(d.lines).toHaveLength(2)
    expect(d.lines[0]).toMatchObject({ code: 'VC500', barcode: '3800123456789', unit: 'бр.', quantity: 2, unit_price: 10, vat_rate: 20, line_total: 20 })
    expect(documentChecks(d, match()).find(c => c.key === 'sum')?.level).toBe('ok')
  })

  it('another XML is not an invoice', () => {
    expect(readUblXml('<root><a>1</a></root>')).toBeNull()
    expect(readUblXml('not xml <<<')).toBeNull()
  })
})

describe('reading helpers', () => {
  it('file kinds', () => {
    expect(fileKind('f.PDF', '')).toBe('pdf')
    expect(fileKind('x', 'image/jpeg')).toBe('image')
    expect(fileKind('e.xml', 'application/octet-stream')).toBe('xml')
    expect(fileKind('t.xlsx', '')).toBe('sheet')
    expect(fileKind('a.docx', 'application/msword')).toBe('other')
  })

  it('a scanned PDF has no text', () => {
    expect(isScan('--- Страница 1 ---\n\n--- Страница 2 ---')).toBe(true)
    expect(isScan('Фактура № 123 Доставчик Фарма Х ЕООД ЕИК 123456789')).toBe(false)
  })

  it('takes the JSON out of an answer', () => {
    expect(parseAnswer('```json\n{"kind":"delivery_note","lines":[{"name":"A","quantity":1}]}\n```')?.kind).toBe('delivery_note')
    expect(parseAnswer('no json')).toBeNull()
  })

  it('the hints for a supplier go into the prompt', () => {
    expect(hintsText(null)).toBe('')
    const t = hintsText({ supplierName: 'Фарма Х', hint: 'Количеството е в кутии по 10', example: { lines: [{ name: 'Витамин', quantity: 20, unit_cost: 1.2 }] } })
    expect(t).toContain('Фарма Х')
    expect(t).toContain('кутии по 10')
    expect(t).toContain('„Витамин“ → 20 бр. по 1.2')
  })
})

describe('keys and names', () => {
  it('doc keys, numbers, ЕИК', () => {
    expect(docKey({ code: 'VC 500', barcode: '380 0123', name: 'Витамин C, 500mg' })).toEqual(['bar:3800123', 'code:vc500', 'name:витамин c 500mg'])
    expect(normalizeDocNumber('№ 0000012345')).toBe('12345')
    expect(cleanEik('BG123456789')).toBe('123456789')
    expect(cleanEik('ЕИК: 123 456 789')).toBe('123456789')
    expect(cleanEik('12345')).toBeNull()
  })

  it('supplier names, product names, order numbers', () => {
    expect(normName('„Фарма Х“ ЕООД')).toBe('фарма х')
    expect(similarity('Витамин C 500 mg x 30 табл.', 'Витамин C 500mg 30 табл')).toBeGreaterThanOrEqual(0.5)
    expect(similarity('Чай лайка', 'Сироп за кашлица')).toBe(0)
    expect(orderNumberOf('Поръчка ПР-000123')).toBe(123)
    expect(orderNumberOf('PR 77')).toBe(77)
    expect(orderNumberOf('няма')).toBeNull()
  })
})

describe('merging the document into the order draft', () => {
  const base = [
    { id: 'i1', product_id: 'p1', supplier_id: 's1', doc_number: null, pack_size: 1, quantity: 5, unit_cost: 1, needs_label: null, plan: [{ store_id: 'st1', planned_qty: 3 }] },
    { id: 'i2', product_id: 'p2', supplier_id: 's1', doc_number: null, pack_size: 1, quantity: 2, unit_cost: 1, needs_label: null, plan: [] },
  ]
  it('same product: the document wins, the plan stays; ordered but not on the document: out; new: added', () => {
    const out = mergeLines(base as any, [
      { product_id: 'p1', quantity: 4, unit_cost: 2.4, lot: 'L1', expiry: '2027-05-31' },
      { product_id: 'p3', quantity: 1, unit_cost: 9, expiry: '05/2027' },
    ], 's1', 'F-1')
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ id: 'i1', quantity: 4, unit_cost: 2.4, doc_number: 'F-1', lot_number: 'L1', expiry_date: '2027-05-31', plan: [{ store_id: 'st1', planned_qty: 3 }] })
    expect(out[1]).toMatchObject({ id: null, product_id: 'p3', plan: [] })
    expect(out[1]).not.toHaveProperty('expiry_date')
  })
})

describe('settings', () => {
  it('the password never goes to the screen', () => {
    const pub = publicInboxSettings({ imap_pass: 'secret', imap_user: 'u@x.bg' } as any)
    expect(JSON.stringify(pub)).not.toContain('secret')
    expect(pub.imap_pass_set).toBe(true)
    expect(pub.imap_host).toBe('zonapharm.com')
  })

  it('an empty password keeps the saved one; another mailbox starts afresh', () => {
    const input = inboxSettingsSchema.parse({ enabled: true, imap_host: 'zonapharm.com', imap_port: 993, imap_secure: true, imap_user: 'b@x.bg', imap_pass: '', only_known: false })
    const out = inboxSettingsUpdate(input, { imap_host: 'zonapharm.com', imap_user: 'a@x.bg', folder: 'INBOX' } as any)
    expect(out).not.toHaveProperty('imap_pass')
    expect(out).toMatchObject({ last_uid: 0, uid_validity: null })
    const same = inboxSettingsUpdate({ ...input, imap_pass: 'new' }, { imap_host: 'zonapharm.com', imap_user: 'b@x.bg', folder: 'INBOX' } as any)
    expect(same).toMatchObject({ imap_pass: 'new' })
    expect(same).not.toHaveProperty('last_uid')
  })

  it('skipped senders: counted, newest first, known ones out', () => {
    const list = mergeSkipped([{ email: 'a@x', count: 1, last_at: '2026-01-01' }], ['a@x', 'b@x', 'c@x'], new Set(['c@x']), '2026-02-01')
    expect(list.map(s => s.email)).toEqual(['a@x', 'b@x'])
    expect(list[0].count).toBe(2)
  })

  it('signatures, invites and logos are no documents', () => {
    expect(skipAttachment({ filename: 'smime.p7s', contentType: 'application/pkcs7-signature', size: 5000, inline: false })).toBe(true)
    expect(skipAttachment({ filename: 'logo.png', contentType: 'image/png', size: 8000, inline: true })).toBe(true)
    expect(skipAttachment({ filename: 'snimka.jpg', contentType: 'image/jpeg', size: 900_000, inline: false })).toBe(false)
    expect(skipAttachment({ filename: 'f.pdf', contentType: 'application/pdf', size: 1000, inline: false })).toBe(false)
  })
})
