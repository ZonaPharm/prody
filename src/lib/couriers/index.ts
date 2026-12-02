import { CARRIER_NAME, type Carrier } from '@/lib/deliveries/carriers'
import { econtClient } from './econt'
import { speedyClient } from './speedy'
import { econtKeys, missingKeyText, pigeonKeys, speedyKeys } from './keys'
import type { CourierClient, Party } from './types'

export { CourierError } from './types'
export type { CourierClient, Party } from './types'

type Env = Record<string, string | undefined>

/**
 * The client for a courier, or why there is none (no keys, or not connected yet),
 * in the words the screen shows. The caller then lets the person type it by hand.
 */
export function courierClient(
  carrier: Carrier,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
): { client: CourierClient; reason: null } | { client: null; reason: string } {
  switch (carrier) {
    case 'econt': {
      const keys = econtKeys(env)
      return keys ? { client: econtClient(keys, fetchImpl), reason: null } : { client: null, reason: missingKeyText(carrier) }
    }
    case 'speedy': {
      const keys = speedyKeys(env)
      return keys ? { client: speedyClient(keys, fetchImpl), reason: null } : { client: null, reason: missingKeyText(carrier) }
    }
    case 'pigeon': {
      // Their API docs are only on a JS-only site; until we have the full documentation
      // we do not guess its fields. Typed by hand, keys or not.
      return {
        client: null,
        reason: pigeonKeys(env)
          ? `${CARRIER_NAME.pigeon} още не е свързан през API (чакаме документацията им): въведете товарителницата на ръка.`
          : missingKeyText(carrier),
      }
    }
  }
}

/** What a store row gives the courier. */
export type StoreAddress = {
  name: string
  city?: string | null
  post_code?: string | null
  street?: string | null
  phone?: string | null
  contact_name?: string | null
}

const ADDRESS_FIELDS: [keyof StoreAddress, string][] = [
  ['city', 'град'],
  ['post_code', 'пощенски код'],
  ['street', 'улица'],
  ['phone', 'телефон'],
  ['contact_name', 'лице за контакт'],
]

/** "Варна: няма пощенски код и телефон (Настройки → Магазини)", or null when all is there. */
export function missingAddressText(store: StoreAddress): string | null {
  const missing = ADDRESS_FIELDS.filter(([k]) => !String(store[k] ?? '').trim()).map(([, label]) => label)
  if (missing.length === 0) return null
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(', ')} и ${missing[missing.length - 1]}`
  return `${store.name}: няма ${list} (Настройки → Магазини)`
}

/** The name printed on the parcel: "Зона Фарма Варна". COURIER_SENDER_NAME overrides the company part. */
export function partyOf(store: StoreAddress, env: Env = process.env): Party {
  const company = (env.COURIER_SENDER_NAME ?? '').trim() || 'Зона Фарма'
  return {
    name: store.name.startsWith(company) ? store.name : `${company} ${store.name}`,
    city: String(store.city ?? '').trim(),
    postCode: String(store.post_code ?? '').trim(),
    street: String(store.street ?? '').trim(),
    phone: String(store.phone ?? '').trim(),
    contact: String(store.contact_name ?? '').trim(),
  }
}
