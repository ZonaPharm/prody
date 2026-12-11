/**
 * Which way the goods go on a document (Владимир, 11.12: „получаваме ли,
 * продаваме ли“). Only a document where one of OUR companies is the buyer is
 * a delivery. Our own invoice to a client, a protocol to a partner or a paper
 * between our own companies is not, and Prody must not offer a delivery for it.
 *
 * Our companies are the ones in Настройки → Входящ мейл (name + ЕИК); without a
 * ЕИК on the document the name is compared, and the brand „Зона Фарм“ counts as ours.
 */
import { cleanEik, DELIVERY_KINDS, normName, type DocKind, type ReadDoc } from './types'

export type Direction = 'in' | 'out' | 'internal' | 'unknown'

export const DIRECTION_LABEL: Record<Direction, string> = {
  in: 'Получаваме стока',
  out: 'Ние продаваме / предаваме',
  internal: 'Между нашите фирми',
  unknown: 'Посоката не е ясна',
}

export type OwnCompany = { name: string; eik: string | null }

export type DirectionInfo = {
  value: Direction
  /** How it was found: ЕИК, name, or set by a person. */
  by: 'eik' | 'name' | 'person' | 'none'
  /** The other side (the supplier on an incoming document, the client on an outgoing one). */
  other: string | null
}

const BRAND = /зона\s*фарм|zona\s*pharm/i

type Party = ReadDoc['supplier']

/** 'eik' / 'name' when the party is one of our companies, null when not. */
export function ownBy(party: Party, own: OwnCompany[]): 'eik' | 'name' | null {
  const eik = cleanEik(party.eik) ?? cleanEik(party.vat_number)
  const eiks = new Set(own.map(o => cleanEik(o.eik)).filter(Boolean))
  if (eik && eiks.has(eik)) return 'eik'
  const n = normName(party.name)
  if (!n) return null
  if (own.some(o => normName(o.name) === n)) return 'name'
  return BRAND.test(String(party.name ?? '').replace(/["„“”']/g, '')) ? 'name' : null
}

export function documentDirection(doc: ReadDoc, own: OwnCompany[]): DirectionInfo {
  const seller = ownBy(doc.supplier, own)
  const buyer = ownBy(doc.buyer, own)
  const by = seller === 'eik' || buyer === 'eik' ? 'eik' : seller || buyer ? 'name' : 'none'
  if (buyer && seller) return { value: 'internal', by, other: null }
  if (buyer) return { value: 'in', by, other: doc.supplier.name }
  if (seller) return { value: 'out', by, other: doc.buyer.name }
  return { value: 'unknown', by: 'none', other: null }
}

/** A person's choice wins over what Prody found. The other side is the party that is not ours. */
export function chosenDirection(value: Direction, doc: ReadDoc, own: OwnCompany[] = []): DirectionInfo {
  if (value === 'internal' || value === 'unknown') return { value, by: 'person', other: null }
  const sellerOurs = !!ownBy(doc.supplier, own)
  const buyerOurs = !!ownBy(doc.buyer, own)
  let other = value === 'in' ? doc.supplier.name : doc.buyer.name
  if (value === 'in' && sellerOurs && !buyerOurs) other = doc.buyer.name
  if (value === 'out' && buyerOurs && !sellerOurs) other = doc.supplier.name
  return { value, by: 'person', other }
}

/**
 * What Prody does with a document: the kind and the direction decide it
 * (Владимир, 11.12: „да се маркира типа на документа и от него да се знае какво прави“).
 */
export function documentAction(kind: DocKind, direction: Direction): { delivery: boolean; dispatch?: boolean; text: string } {
  if (direction === 'unknown') return { delivery: false, text: 'Изберете посоката: от нея зависи дали е доставка.' }
  if (direction === 'internal') return { delivery: false, text: 'Между нашите фирми: не е доставка от доставчик. Остава за справка.' }
  if (kind === 'credit_note') return { delivery: false, text: direction === 'in' ? 'Кредитно известие от доставчик: намалява задължението, не носи стока. Обработва се ръчно.' : 'Наше кредитно известие към клиент: за справка.' }
  if (kind === 'proforma') return { delivery: false, text: 'Проформа: предложение за плащане, стоката още не е дошла. Доставка се прави от фактурата или стоковата разписка.' }
  if (kind === 'order') return { delivery: false, text: direction === 'in' ? 'Поръчка от доставчик/контрагент към нас: за справка.' : 'Наша поръчка или възлагателно писмо: за справка. Доставка се прави, когато дойде стоката.' }
  if (kind === 'other') return { delivery: false, text: 'Друг документ: за справка.' }
  if (direction === 'out') {
    return (DELIVERY_KINDS as readonly string[]).includes(kind)
      ? { delivery: false, dispatch: true, text: 'Изходящ: стоката излиза към клиента. Prody я изписва от Офиса или от външен склад (Изписване към клиент), след като натиснете бутона.' }
      : { delivery: false, text: 'Изходящ документ: за справка.' }
  }
  return { delivery: (DELIVERY_KINDS as readonly string[]).includes(kind), text: 'Получаваме стока: от него се прави доставка (чернова), която проверявате и приемате.' }
}

/** Our companies from the settings field (jsonb), tidied. */
export function ownCompanies(v: unknown): OwnCompany[] {
  if (!Array.isArray(v)) return []
  return v
    .map(o => ({ name: String(o?.name ?? '').trim().slice(0, 200), eik: cleanEik(o?.eik) }))
    .filter(o => o.name || o.eik)
    .slice(0, 20)
}

/**
 * Companies on read documents that look like ours (the brand in the name) and
 * have a ЕИК, offered in the settings with one click. A suggestion only: a
 * person adds it.
 */
export function ownSuggestions(docs: { supplier?: Party | null; buyer?: Party | null }[], own: OwnCompany[]): { name: string; eik: string }[] {
  const have = new Set(own.map(o => cleanEik(o.eik)).filter(Boolean))
  const out = new Map<string, string>()
  for (const d of docs) {
    for (const p of [d.supplier, d.buyer]) {
      if (!p?.name || !BRAND.test(p.name.replace(/["„“”']/g, ''))) continue
      const eik = cleanEik(p.eik) ?? cleanEik(p.vat_number)
      if (eik && !have.has(eik) && !out.has(eik)) out.set(eik, p.name.trim().slice(0, 200))
    }
  }
  return [...out].map(([eik, name]) => ({ name, eik })).slice(0, 6)
}
