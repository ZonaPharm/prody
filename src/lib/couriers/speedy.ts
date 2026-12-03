import type { SpeedyKeys } from './keys'
import { CourierError, type CourierClient, type CourierOffice, type CreateInput, type PickupInput, type TrackResult } from './types'

/**
 * Спиди through its REST API (https://api.speedy.bg/v1, docs api.speedy.bg/web-api.html,
 * JSON schema at /v1/schema). User and password travel in every JSON body. There is no
 * public test account, so this follows the documentation and schema (checked
 * 2026-12-02) and is to be tried with the real account. Bulgarian addresses go as
 * town + post code + the street line in addressNote, without Speedy's own ids.
 */

const TIMEOUT_MS = 20_000
const BULGARIA = 100
/** "Доставена" in Speedy's operation codes. */
export const SPEEDY_DELIVERED = -14

type Fetch = typeof fetch

/** "2026-12-04", "10:00" in Sofia → ISO with Sofia's offset that day (+02:00 or +03:00). */
export function sofiaIso(date: string, time: string): string {
  const guess = new Date(`${date}T${time}:00Z`)
  const sofia = new Date(guess.toLocaleString('en-US', { timeZone: 'Europe/Sofia' }))
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }))
  const hours = Math.round((sofia.getTime() - utc.getTime()) / 3_600_000)
  return `${date}T${time}:00+${String(hours).padStart(2, '0')}:00`
}

export function speedyErrorText(error: any): string {
  const m = typeof error?.message === 'string' ? error.message.trim() : ''
  return m || (error?.code != null ? `грешка ${error.code}` : 'неизвестна грешка')
}

export function speedyClient(keys: SpeedyKeys, fetchImpl: Fetch = fetch): CourierClient {
  const auth = { userName: keys.username, password: keys.password, language: 'BG' }

  async function post(path: string, body: Record<string, unknown>): Promise<Response> {
    try {
      return await fetchImpl(`${keys.baseUrl}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ ...auth, ...body }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (e) {
      throw new CourierError(`Спиди не отговаря${e instanceof Error && e.name === 'TimeoutError' ? ' (изтече времето)' : ''}. Опитайте пак или въведете товарителницата на ръка.`)
    }
  }

  async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
    const res = await post(path, body)
    let json: any = null
    try {
      json = await res.json()
    } catch {
      // not JSON
    }
    if (json?.error) {
      if (/password|парола|user/i.test(json.error.message ?? '') && /invalid|невалид|грешн/i.test(json.error.message ?? '')) {
        throw new CourierError('Спиди не прие ключа (потребител или парола). Проверете SPEEDY_USERNAME и SPEEDY_PASSWORD.')
      }
      throw new CourierError(`Спиди: ${speedyErrorText(json.error)}`)
    }
    if (!res.ok || !json) throw new CourierError(`Спиди: грешка ${res.status}`)
    return json as T
  }

  const phone = (n: string) => ({ number: n })

  return {
    carrier: 'speedy',

    async createWaybill(input: CreateInput) {
      const out = await call<any>('/shipment', {
        sender: {
          ...(keys.clientId ? { clientId: keys.clientId } : {}),
          phone1: phone(input.sender.phone),
          contactName: input.sender.contact,
          ...(input.dropoffOffice && Number.isInteger(Number(input.dropoffOffice)) ? { dropoffOfficeId: Number(input.dropoffOffice) } : {}),
        },
        recipient: {
          clientName: input.receiver.name,
          contactName: input.receiver.contact,
          privatePerson: false,
          phone1: phone(input.receiver.phone),
          address: {
            countryId: BULGARIA,
            siteName: input.receiver.city,
            postCode: input.receiver.postCode,
            addressNote: input.receiver.street,
          },
        },
        service: { serviceId: keys.serviceId, autoAdjustPickupDate: true },
        content: {
          parcelsCount: input.parcels,
          totalWeight: input.weightKg,
          contents: input.description.slice(0, 100),
          package: 'BOX',
        },
        payment: { courierServicePayer: 'SENDER' },
        ref1: input.reference.slice(0, 30),
      })
      if (!out?.id) throw new CourierError('Спиди не върна номер на товарителница')
      return {
        number: String(out.id),
        price: typeof out.price?.total === 'number' ? out.price.total : null,
        currency: out.price?.currency ?? null,
      }
    },

    async cancelWaybill(number: string) {
      await call('/shipment/cancel', { shipmentId: number, comment: 'Отказана от Prody' })
    },

    async label(number: string) {
      // The first parcel of a shipment has the shipment's number; Speedy prints all of them.
      const res = await post('/print', { format: 'pdf', paperSize: 'A6', parcels: [{ parcel: { id: number } }] })
      if ((res.headers.get('content-type') ?? '').includes('application/pdf')) {
        return { pdf: await res.arrayBuffer() }
      }
      let json: any = null
      try {
        json = await res.json()
      } catch {
        // neither
      }
      throw new CourierError(`Спиди: ${json?.error ? speedyErrorText(json.error) : 'етикетът не беше получен'}`)
    },

    async track(numbers: string[]): Promise<TrackResult[]> {
      const rows: TrackResult[] = []
      // Up to 10 parcels a request.
      for (let i = 0; i < numbers.length; i += 10) {
        const out = await call<any>('/track', {
          parcels: numbers.slice(i, i + 10).map(id => ({ id })),
          lastOperationOnly: false,
        })
        for (const p of out?.parcels ?? []) {
          if (!p?.parcelId || p.error) continue
          const ops: any[] = Array.isArray(p.operations) ? p.operations : []
          const delivered = ops.find(o => o?.operationCode === SPEEDY_DELIVERED)
          const last = ops.reduce<any>((a, o) => (!a || String(o?.dateTime ?? '') > String(a?.dateTime ?? '') ? o : a), null)
          rows.push({
            number: String(p.parcelId),
            status: String((delivered ?? last)?.description ?? ''),
            delivered: !!delivered,
            at: (delivered ?? last)?.dateTime ? new Date((delivered ?? last).dateTime).toISOString() : null,
          })
        }
      }
      return rows
    },

    async offices(city: string): Promise<CourierOffice[]> {
      const out = await call<any>('/location/office', { countryId: BULGARIA, ...(city.trim() ? { siteName: city.trim() } : {}) })
      return (out?.offices ?? [])
        .filter((o: any) => o?.dropOffAllowed !== false)
        .map((o: any) => ({
          code: String(o.id),
          name: String(o.name ?? o.id),
          address: String(o?.address?.fullAddressString ?? o?.address?.localAddressString ?? '').trim(),
        }))
    },

    async requestPickup(input: PickupInput) {
      const out = await call<any>('/pickup', {
        pickupDateTime: sofiaIso(input.date, input.from),
        autoAdjustPickupDate: true,
        pickupScope: 'EXPLICIT_SHIPMENT_ID_LIST',
        explicitShipmentIdList: input.numbers,
        visitEndTime: input.to,
        contactName: input.sender.contact,
        phoneNumber: phone(input.sender.phone),
      })
      const order = out?.orders?.[0]
      return { id: order?.id != null ? String(order.id) : null, warning: null }
    },
  }
}
