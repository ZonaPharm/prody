/**
 * An e-invoice as XML (UBL 2.1 Invoice / CreditNote, the European EN 16931
 * format): read exactly, without the AI. Any other XML is returned as null and
 * then goes to the AI as text, like a PDF.
 */
import { XMLParser } from 'fast-xml-parser'
import { cleanEik, readDocSchema, type ReadDoc } from './types'

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  trimValues: true,
  // Entities are not expanded: a file from outside must not blow up into gigabytes.
  processEntities: false,
  isArray: name => ['InvoiceLine', 'CreditNoteLine', 'TaxSubtotal', 'PartyTaxScheme', 'PartyIdentification', 'AdditionalItemIdentification'].includes(name),
})

/** UN/ECE unit codes of e-invoices, as people write them. */
const UNITS: Record<string, string> = { H87: 'бр.', C62: 'бр.', EA: 'бр.', PCE: 'бр.', XPK: 'оп.', PK: 'оп.', XBX: 'кутия', BX: 'кутия', KGM: 'кг', LTR: 'л', MTR: 'м', SET: 'к-т' }

function txt(v: any): string | null {
  if (v == null) return null
  if (typeof v === 'object') return v['#text'] != null ? String(v['#text']).trim() || null : null
  return String(v).trim() || null
}
function n(v: any): number | null {
  const t = txt(v)
  if (t == null) return null
  const x = Number(t)
  return Number.isFinite(x) ? x : null
}

function partyOf(p: any): { name: string | null; eik: string | null; vat_number: string | null } {
  const party = p?.Party ?? {}
  const name = txt(party?.PartyLegalEntity?.RegistrationName) ?? txt(party?.PartyName?.Name)
  const vat = (party?.PartyTaxScheme ?? []).map((s: any) => txt(s?.CompanyID)).find(Boolean) ?? null
  const ids = [
    txt(party?.PartyLegalEntity?.CompanyID),
    ...(party?.PartyIdentification ?? []).map((i: any) => txt(i?.ID)),
    vat,
  ]
  const eik = ids.map(cleanEik).find(Boolean) ?? null
  return { name, eik, vat_number: vat }
}

/** null: not a UBL invoice (or not XML at all). */
const PAY_MEANS: Record<string, { method: string; paid: boolean | null }> = {
  '10': { method: 'в брой', paid: true },
  '48': { method: 'с карта', paid: true },
  '54': { method: 'с карта', paid: true },
  '55': { method: 'с карта', paid: true },
  '30': { method: 'банков превод', paid: false },
  '31': { method: 'банков превод', paid: false },
  '42': { method: 'банков превод', paid: false },
  '58': { method: 'банков превод', paid: false },
  '97': { method: 'прихващане', paid: null },
}

/** How it is paid, from UBL PaymentMeans, the due date and a payable amount of 0. */
export function ublPayment(inv: any, total: any): { method: string | null; due_date: string | null; paid: boolean | null } {
  const means = Array.isArray(inv.PaymentMeans) ? inv.PaymentMeans[0] : inv.PaymentMeans
  const code = txt(means?.PaymentMeansCode)
  const known = code ? PAY_MEANS[code] : undefined
  const due = txt(inv.PaymentDueDate) ?? txt(means?.PaymentDueDate)
  const payable = n(total?.PayableAmount)
  const prepaid = n(total?.PrepaidAmount)
  const paidByAmount = payable === 0 && (prepaid ?? 0) > 0 ? true : null
  return { method: known?.method ?? null, due_date: due, paid: paidByAmount ?? known?.paid ?? null }
}

export function readUblXml(source: string): ReadDoc | null {
  if (source.length > 5_000_000) return null
  let root: any
  try {
    root = parser.parse(source)
  } catch {
    return null
  }
  const credit = !!root?.CreditNote
  const inv = root?.Invoice ?? root?.CreditNote
  if (!inv || typeof inv !== 'object') return null

  const lines = (credit ? inv.CreditNoteLine : inv.InvoiceLine) ?? []
  const total = inv.LegalMonetaryTotal ?? {}
  const taxTotal = Array.isArray(inv.TaxTotal) ? inv.TaxTotal[0] : inv.TaxTotal

  const doc = {
    kind: credit ? 'credit_note' : 'invoice',
    number: txt(inv.ID),
    date: txt(inv.IssueDate),
    supplier: partyOf(inv.AccountingSupplierParty),
    buyer: partyOf(inv.AccountingCustomerParty),
    currency: txt(inv.DocumentCurrencyCode),
    order_ref: txt(inv.OrderReference?.ID),
    totals: {
      net: n(total.TaxExclusiveAmount) ?? n(total.LineExtensionAmount),
      vat: n(taxTotal?.TaxAmount),
      gross: n(total.TaxInclusiveAmount) ?? n(total.PayableAmount),
    },
    lines: lines.map((l: any) => {
      const qty = n(credit ? l.CreditedQuantity : l.InvoicedQuantity)
      const unitCode = credit ? l.CreditedQuantity?.['@unitCode'] : l.InvoicedQuantity?.['@unitCode']
      const base = n(l.Price?.BaseQuantity) || 1
      const price = n(l.Price?.PriceAmount)
      return {
        code: txt(l.Item?.SellersItemIdentification?.ID),
        barcode: txt(l.Item?.StandardItemIdentification?.ID),
        name: txt(l.Item?.Name) ?? txt(l.Item?.Description) ?? '',
        quantity: qty,
        unit: unitCode ? (UNITS[String(unitCode).toUpperCase()] ?? String(unitCode)) : null,
        unit_price: price != null ? price / base : null,
        unit_price_vat: null,
        vat_rate: n(l.Item?.ClassifiedTaxCategory?.Percent),
        line_total: n(l.LineExtensionAmount),
        lot: null,
        expiry: null,
      }
    }),
    payment: ublPayment(inv, total),
    notes: txt(inv.Note),
  }
  const parsed = readDocSchema.safeParse(doc)
  return parsed.success ? parsed.data : null
}
