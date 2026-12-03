import type { Carrier } from '@/lib/deliveries/carriers'

/**
 * What every courier client does, whatever the company (Еконт, Спиди, Пиджън).
 * The keys come from the environment; without them there is no client and the
 * screens fall back to typing the waybill by hand (src/lib/couriers/keys.ts).
 */

/** A sender or a receiver: a store, from Настройки → Магазини. */
export type Party = {
  /** The name on the parcel: "Зона Фарма Варна". */
  name: string
  city: string
  postCode: string
  /** "ул. Преслав 12" */
  street: string
  phone: string
  contact: string
}

export type CreateInput = {
  sender: Party
  receiver: Party
  /** Boxes. */
  parcels: number
  /** All the boxes together. */
  weightKg: number
  description: string
  /** Our number, printed on the label where the courier allows it: "П-000045". */
  reference: string
  /** Our person takes the boxes to this courier office (its code); otherwise from the sender's address. */
  dropoffOffice?: string | null
}

/** A courier office to take the boxes to. */
export type CourierOffice = {
  code: string
  name: string
  address: string
}

export type CreateResult = {
  number: string
  /** What the courier charges, with VAT; null when it does not say. */
  price: number | null
  currency: string | null
}

export type TrackResult = {
  number: string
  /** The courier's own words for the last step: "Доставена", "В офис Варна". */
  status: string
  delivered: boolean
  /** When it was delivered, or when the last step happened. ISO. */
  at: string | null
}

export type PickupInput = {
  sender: Party
  numbers: string[]
  parcels: number
  weightKg: number
  /** YYYY-MM-DD, Sofia time. */
  date: string
  /** HH:MM, Sofia time. */
  from: string
  to: string
}

export interface CourierClient {
  carrier: Carrier
  createWaybill(input: CreateInput): Promise<CreateResult>
  /** Cancel a waybill that has not been handed over. */
  cancelWaybill(number: string): Promise<void>
  /** The label to print and stick on the boxes, as a PDF. */
  label(number: string): Promise<{ pdf: ArrayBuffer } | { url: string }>
  /** null when the courier has no tracking through its API yet. */
  track: ((numbers: string[]) => Promise<TrackResult[]>) | null
  /** Offices in a town, for "занасяме в офис". */
  offices(city: string): Promise<CourierOffice[]>
  /** Ask a courier to come and take the boxes. Returns the courier's request number when it gives one. */
  requestPickup: ((input: PickupInput) => Promise<{ id: string | null; warning: string | null }>) | null
}

/**
 * Something the courier refused or could not do, in Bulgarian, ready for the screen:
 * "Еконт: Невалиден град на получателя".
 */
export class CourierError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CourierError'
  }
}
