import type { EcontKeys } from './keys'
import { CourierError, type CourierClient, type CourierOffice, type CreateInput, type Party, type PickupInput, type TrackResult } from './types'

/**
 * Еконт through its JSON services (https://ee.econt.com/services, demo at
 * demo.econt.com/ee/services). Basic auth with the account's user and password.
 * Tried against the demo on 2026-12-02: createLabel (calculate/validate/create),
 * getShipmentStatuses, requestCourier, deleteLabels.
 */

const TIMEOUT_MS = 20_000
/** All Bulgarian offices come in one answer (~1.7 MB); kept for six hours per server instance. */
const OFFICES_TTL_MS = 6 * 60 * 60 * 1000
const officeCache = new Map<string, { at: number; offices: any[] }>()

type Fetch = typeof fetch

/** "ул. Преслав 12" → street "ул. Преслав", number "12"; no number → all in street. */
export function splitStreet(line: string): { street: string; num: string } {
  const m = /^(.*?\S)\s+(\d+[\p{L}\d/-]*)\s*$/u.exec(line.trim())
  return m ? { street: m[1], num: m[2] } : { street: line.trim(), num: '' }
}

function address(p: Party) {
  const { street, num } = splitStreet(p.street)
  return {
    city: { country: { code3: 'BGR' }, name: p.city, postCode: p.postCode },
    street,
    ...(num ? { num } : {}),
  }
}

/** Еконт nests its reasons; the useful words are in the innermost messages. */
export function econtErrorText(body: unknown): string {
  const parts: string[] = []
  const walk = (e: any) => {
    if (!e || typeof e !== 'object') return
    const m = typeof e.message === 'string' ? e.message.trim() : ''
    if (m && !/^[\s:]*$/.test(m)) parts.push(m.replace(/:\s*$/, ''))
    for (const inner of Array.isArray(e.innerErrors) ? e.innerErrors : []) walk(inner)
  }
  walk(body)
  return parts.length ? parts.join(': ') : 'неизвестна грешка'
}

export function econtClient(keys: EcontKeys, fetchImpl: Fetch = fetch): CourierClient {
  const auth = 'Basic ' + Buffer.from(`${keys.username}:${keys.password}`).toString('base64')

  async function call<T>(service: string, body: unknown): Promise<T> {
    let res: Response
    try {
      res = await fetchImpl(`${keys.baseUrl}/${service}.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: auth },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      throw new CourierError(`Еконт не отговаря${e instanceof Error && e.name === 'TimeoutError' ? ' (изтече времето)' : ''}. Опитайте пак или въведете товарителницата на ръка.`)
    }
    let json: any = null
    try {
      json = await res.json()
    } catch {
      // not JSON: handled below
    }
    if (!res.ok || (json && typeof json.type === 'string' && json.type.startsWith('Ex'))) {
      if (res.status === 401 || /потребителско име|парола/i.test(json?.message ?? '')) {
        throw new CourierError('Еконт не прие ключа (потребител или парола). Проверете ECONT_USERNAME и ECONT_PASSWORD.')
      }
      throw new CourierError(`Еконт: ${json ? econtErrorText(json) : `грешка ${res.status}`}`)
    }
    return json as T
  }

  return {
    carrier: 'econt',

    async createWaybill(input: CreateInput) {
      const out = await call<any>('Shipments/LabelService.createLabel', {
        mode: 'create',
        label: {
          senderClient: { name: input.sender.name, phones: [input.sender.phone] },
          senderAgent: { name: input.sender.contact, phones: [input.sender.phone] },
          ...(input.dropoffOffice ? { senderOfficeCode: input.dropoffOffice } : { senderAddress: address(input.sender) }),
          receiverClient: { name: input.receiver.name, phones: [input.receiver.phone] },
          receiverAgent: { name: input.receiver.contact, phones: [input.receiver.phone] },
          receiverAddress: address(input.receiver),
          packCount: input.parcels,
          shipmentType: 'PACK',
          weight: input.weightKg,
          shipmentDescription: input.description,
          orderNumber: input.reference,
        },
      })
      const label = out?.label
      if (!label?.shipmentNumber) throw new CourierError('Еконт не върна номер на товарителница')
      return {
        number: String(label.shipmentNumber),
        price: typeof label.totalPrice === 'number' ? label.totalPrice : null,
        currency: label.currency ?? null,
      }
    },

    async cancelWaybill(number: string) {
      const out = await call<any>('Shipments/LabelService.deleteLabels', { shipmentNumbers: [number] })
      const err = out?.results?.find((r: any) => String(r.shipmentNum) === number)?.error
      if (err) throw new CourierError(`Еконт: ${typeof err === 'string' ? err : econtErrorText(err)}`)
    },

    async label(number: string) {
      const out = await call<any>('Shipments/ShipmentService.getShipmentStatuses', { shipmentNumbers: [number] })
      const st = out?.shipmentStatuses?.[0]
      if (st?.error) throw new CourierError(`Еконт: ${econtErrorText(st.error)}`)
      const url = st?.status?.pdfURL
      if (!url) throw new CourierError('Еконт не върна етикет за тази товарителница')
      return { url: String(url).replace(/^http:\/\//, 'https://') }
    },

    async track(numbers: string[]): Promise<TrackResult[]> {
      if (numbers.length === 0) return []
      const out = await call<any>('Shipments/ShipmentService.getShipmentStatuses', { shipmentNumbers: numbers })
      const rows: TrackResult[] = []
      for (const s of out?.shipmentStatuses ?? []) {
        const st = s?.status
        if (!st?.shipmentNumber) continue
        const events: any[] = Array.isArray(st.trackingEvents) ? st.trackingEvents : []
        const last = events.reduce<any>((a, e) => (!a || (e?.time ?? 0) > (a?.time ?? 0) ? e : a), null)
        const delivered = st.deliveryTime != null
        const ms = delivered ? st.deliveryTime : last?.time ?? null
        rows.push({
          number: String(st.shipmentNumber),
          status: String(st.shortDeliveryStatus ?? last?.destinationDetails ?? ''),
          delivered,
          at: typeof ms === 'number' ? new Date(ms).toISOString() : null,
        })
      }
      return rows
    },

    async offices(city: string): Promise<CourierOffice[]> {
      const key = keys.baseUrl
      let cached = officeCache.get(key)
      if (!cached || Date.now() - cached.at > OFFICES_TTL_MS) {
        const out = await call<any>('Nomenclatures/NomenclaturesService.getOffices', { countryCode: 'BGR' })
        cached = { at: Date.now(), offices: Array.isArray(out?.offices) ? out.offices : [] }
        officeCache.set(key, cached)
      }
      const want = city.trim().toLowerCase()
      return cached.offices
        .filter(o => !want || String(o?.address?.city?.name ?? '').trim().toLowerCase() === want)
        .map(o => ({
          code: String(o.code),
          name: String(o.name ?? o.code),
          address: String(o?.address?.fullAddress ?? '').replace(/\s+/g, ' ').trim(),
        }))
    },

    async requestPickup(input: PickupInput) {
      const out = await call<any>('Shipments/ShipmentService.requestCourier', {
        requestTimeFrom: `${input.date} ${input.from}:00`,
        requestTimeTo: `${input.date} ${input.to}:00`,
        shipmentType: 'PACK',
        shipmentPackCount: input.parcels,
        shipmentWeight: input.weightKg,
        senderClient: { name: input.sender.name, phones: [input.sender.phone] },
        senderAgent: { name: input.sender.contact, phones: [input.sender.phone] },
        senderAddress: address(input.sender),
        attachShipments: input.numbers,
      })
      const warning = [out?.warnings, out?.delayedRequestWarning]
        .filter((w: unknown) => typeof w === 'string' && w.trim())
        .map((w: string) => w.replace(/<br\s*\/?>/gi, ' ').trim())
        .join(' ')
      return { id: out?.courierRequestID ? String(out.courierRequestID) : null, warning: warning || null }
    },
  }
}
