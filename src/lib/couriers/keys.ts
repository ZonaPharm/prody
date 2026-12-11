import { CARRIER_NAME, type Carrier } from '@/lib/deliveries/carriers'

/**
 * The courier accounts, from the environment (Vercel → Settings → Environment
 * Variables; Preview first, then Production). Never in git, never in chat.
 *
 *   Еконт   ECONT_USERNAME, ECONT_PASSWORD       (ECONT_DEMO=1 uses demo.econt.com)
 *   Спиди   SPEEDY_USERNAME, SPEEDY_PASSWORD     (SPEEDY_CLIENT_ID, SPEEDY_SERVICE_ID optional)
 *   Пиджън  PIGEON_API_KEY, PIGEON_API_SECRET    (PIGEON_DEMO=1 uses their sandbox;
 *                                                PIGEON_BOX_CM="40x30x30" box size, optional)
 *
 * A courier without its keys simply has no client: the screens say so in one line
 * and the waybill is typed by hand, as before. Nothing breaks.
 */

export type EcontKeys = { username: string; password: string; baseUrl: string }
export type SpeedyKeys = { username: string; password: string; baseUrl: string; clientId: number | null; serviceId: number }
export type PigeonKeys = { apiKey: string; apiSecret: string; baseUrl: string }

type Env = Record<string, string | undefined>

/** Trimmed; quotes around a pasted value are dropped too. */
const val = (env: Env, name: string) => (env[name] ?? '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim()
const on = (env: Env, name: string) => ['1', 'true', 'yes'].includes(val(env, name).toLowerCase())

export function econtKeys(env: Env = process.env): EcontKeys | null {
  const username = val(env, 'ECONT_USERNAME')
  const password = val(env, 'ECONT_PASSWORD')
  if (!username || !password) return null
  return {
    username,
    password,
    baseUrl: on(env, 'ECONT_DEMO') ? 'https://demo.econt.com/ee/services' : 'https://ee.econt.com/services',
  }
}

export function speedyKeys(env: Env = process.env): SpeedyKeys | null {
  const username = val(env, 'SPEEDY_USERNAME')
  const password = val(env, 'SPEEDY_PASSWORD')
  if (!username || !password) return null
  const clientId = Number(val(env, 'SPEEDY_CLIENT_ID'))
  const serviceId = Number(val(env, 'SPEEDY_SERVICE_ID'))
  return {
    username,
    password,
    baseUrl: 'https://api.speedy.bg/v1',
    clientId: Number.isInteger(clientId) && clientId > 0 ? clientId : null,
    // 505: "СТАНДАРТ 24 ЧАСА", the usual domestic service.
    serviceId: Number.isInteger(serviceId) && serviceId > 0 ? serviceId : 505,
  }
}

export function pigeonKeys(env: Env = process.env): PigeonKeys | null {
  const apiKey = val(env, 'PIGEON_API_KEY')
  const apiSecret = val(env, 'PIGEON_API_SECRET')
  if (!apiKey || !apiSecret) return null
  return {
    apiKey,
    apiSecret,
    baseUrl: on(env, 'PIGEON_DEMO') ? 'https://api-demo.pigeonexpress.com/v1' : 'https://api.pigeonexpress.com/v1',
  }
}

/** Which couriers have their keys, for the screens (no secret leaves the server). */
export function couriersWithKeys(env: Env = process.env): Record<Carrier, boolean> {
  return { econt: !!econtKeys(env), speedy: !!speedyKeys(env), pigeon: !!pigeonKeys(env) }
}

/** The one line a screen shows when a courier has no keys yet. */
export function missingKeyText(carrier: Carrier): string {
  return `Няма ключ за ${CARRIER_NAME[carrier]}: въведете товарителницата на ръка.`
}
