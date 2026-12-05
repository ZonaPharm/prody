/**
 * Datecs BluePad-50 Plus (datecs pay) card terminal on the till's computer: the
 * frames the till sends it over the USB serial port (COM, 115200 8N1).
 *
 * Read from a USB capture of Mistral paying 0,50 € on the terminal (05.12.2026), not
 * from a spec: only what was seen there is used, and anything else is "not approved".
 *
 *   frame  = 0x3E '>' | cmd | 0x00 | len (2 bytes, big endian) | data | XOR of all bytes before
 *   PC 01            → T 00 info ("DATECS PAY", serial)
 *   PC 40 [03]       → T 00 [04 00]
 *   PC 3D [03]       → T 00            (Mistral sends it before and after a payment)
 *   PC 3D [01 01 | 9A 03 YYMMDD (BCD) | 81 04 amount in cents] → T 00, then
 *   T 0B [...]       status while the customer pays (several)
 *   T 0E [01 | DF05 04 code | DF06 04 | 81 04 amount | 9F41 04 seq | DF07 RRN | DF08 auth code]
 */

export const FRAME_START = 0x3e

export const CMD = {
  reply: 0x00,
  info: 0x01,
  status: 0x40,
  transaction: 0x3d,
  event: 0x0b,
  result: 0x0e,
} as const

export type Frame = { cmd: number; data: Uint8Array }

function xor(bytes: Uint8Array, end: number): number {
  let x = 0
  for (let i = 0; i < end; i++) x ^= bytes[i]
  return x
}

export function encodeFrame(cmd: number, data: ArrayLike<number> = []): Uint8Array {
  if (data.length > 0xffff) throw new Error('frame too long')
  const out = new Uint8Array(5 + data.length + 1)
  out[0] = FRAME_START
  out[1] = cmd
  out[2] = 0
  out[3] = (data.length >> 8) & 0xff
  out[4] = data.length & 0xff
  out.set(Array.from(data), 5)
  out[out.length - 1] = xor(out, out.length - 1)
  return out
}

/**
 * Frames found in what the terminal has sent so far. `rest` is an unfinished frame
 * to keep for the next read; bytes that cannot start a frame are dropped, and a frame
 * whose checksum is wrong is counted in `bad` and skipped.
 */
export function decodeFrames(buf: Uint8Array): { frames: Frame[]; rest: Uint8Array; bad: number } {
  const frames: Frame[] = []
  let bad = 0
  let i = 0
  while (i < buf.length) {
    if (buf[i] !== FRAME_START) { i++; continue }
    if (buf.length - i < 6) break
    const len = (buf[i + 3] << 8) | buf[i + 4]
    const total = 5 + len + 1
    if (buf.length - i < total) break
    const frame = buf.subarray(i, i + total)
    if (xor(frame, total - 1) !== frame[total - 1]) { bad++; i++; continue }
    frames.push({ cmd: frame[1], data: frame.slice(5, 5 + len) })
    i += total
  }
  return { frames, rest: buf.slice(i), bad }
}

/** BER-TLV as the terminal uses it (tags of 1 or 2 bytes, short lengths). */
export function readTlv(data: Uint8Array, from = 0): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>()
  let i = from
  while (i < data.length) {
    let tag = data[i++]
    let tagHex = tag.toString(16).padStart(2, '0')
    if ((tag & 0x1f) === 0x1f) {
      if (i >= data.length) break
      tag = data[i++]
      tagHex += tag.toString(16).padStart(2, '0')
    }
    if (i >= data.length) break
    let len = data[i++]
    if (len === 0x81) { if (i >= data.length) break; len = data[i++] }
    else if (len > 0x81) break
    if (i + len > data.length) break
    out.set(tagHex.toUpperCase(), data.slice(i, i + len))
    i += len
  }
  return out
}

function bcd(n: number): number {
  return ((Math.floor(n / 10) % 10) << 4) | (n % 10)
}

function u32(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
}

function readU32(b: Uint8Array | undefined): number | null {
  if (!b || b.length !== 4) return null
  return ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]
}

/** Euros as the terminal's whole cents; refuses what is not a positive amount. */
export function toCents(amount: number): number {
  const cents = Math.round(amount * 100)
  if (!Number.isFinite(cents) || cents <= 0 || cents > 0xffffffff) throw new Error('Невалидна сума за терминала')
  return cents
}

/** Data of „pay this amount“ (3D 01 01 …): the date as BCD YYMMDD and the amount in cents. */
export function purchaseData(cents: number, date: { year: number; month: number; day: number }): Uint8Array {
  return Uint8Array.from([
    0x01, 0x01,
    0x9a, 0x03, bcd(date.year % 100), bcd(date.month), bcd(date.day),
    0x81, 0x04, ...u32(cents),
  ])
}

/** The tags Mistral asks for after a payment (receipt data); sent the same way. */
export const RECEIPT_TAGS = Uint8Array.from([
  0x02, 0x81, 0x84,
  0x9a, 0x5f, 0x20, 0x9f, 0x04, 0x9f, 0x06, 0x9f, 0x16, 0x9f, 0x1c, 0x9f, 0x21, 0x9f, 0x26, 0x9f, 0x41,
  0xdf, 0x00, 0xdf, 0x01, 0xdf, 0x02, 0xdf, 0x03, 0xdf, 0x04, 0xdf, 0x05, 0xdf, 0x06, 0xdf, 0x07, 0xdf, 0x08,
  0xdf, 0x09, 0xdf, 0x0a, 0xdf, 0x10, 0xdf, 0x12, 0xdf, 0x19, 0xdf, 0x23, 0xdf, 0x25, 0xdf, 0x27, 0xdf, 0x28,
  0xdf, 0x29, 0xdf, 0x2e, 0xdf, 0x2f, 0xdf, 0x30, 0xdf, 0x31, 0xdf, 0x60, 0xdf, 0x61, 0xdf, 0x62, 0xdf, 0x63,
  0xdf, 0x79, 0xdf, 0x7d, 0xdf, 0x7e, 0xdf, 0x7f,
])

function bcdDigits(b: Uint8Array): string {
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

/** 00 00 17 80 → "001780": the last six digits, as on the terminal's slip. */
function slipSeq(b: Uint8Array): string {
  return bcdDigits(b).slice(-6)
}

export type TerminalInfo = { name: string; serial: string }

function ascii(b: Uint8Array): string {
  let s = ''
  for (const c of b) if (c >= 0x20 && c < 0x7f) s += String.fromCharCode(c)
  return s.trim()
}

/** The reply to PC 01: "DATECS PAY" and the terminal's serial, as far as they can be read. */
export function readInfo(data: Uint8Array): TerminalInfo {
  // 12 0F 25 01 01 | name (16 bytes, zero padded) | serial (8 + zeros) | …
  const name = ascii(data.subarray(5, 21))
  const serial = ascii(data.subarray(21, 33))
  return { name, serial }
}

export type PaymentResult = {
  approved: boolean
  /** Cents the terminal says it took. */
  amount: number | null
  code: number | null
  rrn: string
  authCode: string
  seq: number | null
  /** The transaction number as the slip prints it (BCD, e.g. "001780"). */
  seqText: string | null
}

/**
 * The terminal's answer to a payment (T 0E). Approved only as seen in Mistral's
 * capture: lead byte 01, DF05 all zero, an authorization code, and the very amount
 * that was asked for. Anything else is "not approved" and the seller looks at the
 * terminal.
 */
export function readPaymentResult(data: Uint8Array, askedCents: number): PaymentResult {
  const tlv = readTlv(data, 1)
  const code = readU32(tlv.get('DF05'))
  const amount = readU32(tlv.get('81'))
  const rrn = ascii(tlv.get('DF07') ?? new Uint8Array())
  const authCode = ascii(tlv.get('DF08') ?? new Uint8Array())
  const seqTag = tlv.get('9F41')
  const seq = readU32(seqTag)
  const seqText = seqTag ? slipSeq(seqTag) : null
  const approved = data[0] === 0x01 && code === 0 && authCode.length > 0 && amount === askedCents
  return { approved, amount, code, rrn, authCode, seq, seqText }
}

/** The status number in a T 0B frame (82 00 C1 02 00 xx), for the record. */
export function readEvent(data: Uint8Array): number | null {
  const tlv = readTlv(data)
  const v = tlv.get('C1')
  if (!v || v.length === 0) return null
  return v.reduce((n, b) => (n << 8) | b, 0)
}

export function toHex(b: Uint8Array): string {
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
}

/**
 * The terminal's receipt data (reply to RECEIPT_TAGS): TLV, maybe after one status
 * byte. The reading that uses up the whole reply wins.
 */
export function readReceiptData(data: Uint8Array): Map<string, Uint8Array> {
  let best = new Map<string, Uint8Array>()
  let bestUsed = -1
  for (const from of [0, 1]) {
    const tlv = readTlv(data, from)
    let used = from
    for (const [tag, v] of tlv) used += tag.length / 2 + 1 + (v.length >= 0x80 ? 1 : 0) + v.length
    if (used === data.length) return tlv
    if (used > bestUsed) { best = tlv; bestUsed = used }
  }
  return best
}

const CP1251_HIGH = 'ЂЃ‚ѓ„…†‡€‰Љ‹ЊЌЋЏђ‘’“”•–—\u0098™љ›њќћџ ЎўЈ¤Ґ¦§Ё©Є«¬­®Ї°±Ііґµ¶·ё№є»јЅѕїАБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя'

/** Text the terminal sends (cp1251), or null when the bytes are not printable text. */
export function tlvText(b: Uint8Array | undefined): string | null {
  if (!b || b.length === 0) return null
  let s = ''
  for (const c of b) {
    if (c === 0) continue
    if (c >= 0x20 && c < 0x7f) s += String.fromCharCode(c)
    else if (c >= 0x80) s += CP1251_HIGH[c - 0x80]
    else return null
  }
  s = s.trim()
  return s || null
}


/** Lines of the card slip printed on the fiscal receipt (like Mistral does), at most `width` characters each. */
export function cardSlipLines(
  result: PaymentResult,
  receipt: Map<string, Uint8Array> | null,
  opts: { width?: number; now?: Date } = {},
): string[] {
  // ErpNet.FP cuts DP-150 comment lines at 36 characters (CommentTextMaxLength).
  const width = opts.width ?? 36
  const tags = receipt ?? new Map<string, Uint8Array>()
  const fit = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, width)
  const pair = (a: string, b: string) => {
    if (!a || !b) return fit(a || b)
    const gap = width - a.length - b.length
    return gap >= 1 ? a + ' '.repeat(gap) + b : fit(`${a} ${b}`)
  }
  const lines: string[] = ['ПЛАЩАНЕ С КАРТА']
  const tid = tlvText(tags.get('9F1C'))
  const seqTag = tags.get('9F41')
  const seq = seqTag ? slipSeq(seqTag) : result.seqText
  if (seq || tid) lines.push(pair(seq ? `No ${seq}` : '', tid ? `Терм. ${tid}` : ''))
  const amount = result.amount ?? 0
  lines.push(pair('Сума', `EUR ${(amount / 100).toFixed(2)}`))
  if (result.authCode || result.rrn) lines.push(pair(result.authCode ? `AC ${result.authCode}` : '', result.rrn ? `RRN ${result.rrn}` : ''))
  const aid = tags.get('9F06')
  if (aid && aid.length >= 5) lines.push(fit(`AID ${bcdDigits(aid).toUpperCase()}`))
  const date = tags.get('9A')
  const time = tags.get('9F21')
  if (date?.length === 3) {
    const d = bcdDigits(date)
    const t = time?.length === 3 ? bcdDigits(time) : null
    lines.push(fit(`${d.slice(4, 6)}/${d.slice(2, 4)}/20${d.slice(0, 2)}${t ? ` ${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}` : ''}`))
  } else if (opts.now) {
    const n = opts.now
    const p = (x: number) => String(x).padStart(2, '0')
    lines.push(`${p(n.getDate())}/${p(n.getMonth() + 1)}/${n.getFullYear()} ${p(n.getHours())}:${p(n.getMinutes())}`)
  }
  return lines.map(l => l.trimEnd().slice(0, width)).filter(Boolean)
}
