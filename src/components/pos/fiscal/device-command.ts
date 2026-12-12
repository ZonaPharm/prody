import type { TillDevice } from '@/lib/fiscal/server'
import { BridgeError, runCommand, type DeviceCommand } from '@/lib/fiscal/bridge'

export const COMMAND_TEXT: Record<DeviceCommand, string> = {
  xreport: 'X отчет', zreport: 'Z отчет', deposit: 'Внесени пари', withdraw: 'Изнесени пари', duplicate: 'Дубликат',
}

/** Keeps a record of a device job in Prody (fiscal_operations); offline it is skipped. */
async function logOperation(device: TillDevice, kind: DeviceCommand, ok: boolean, message: string | null, amount?: number) {
  try {
    await fetch('/api/fiscal/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: device.id, kind, ok, message, amount: amount ?? null, done_at: new Date().toISOString() }),
    })
  } catch { /* offline: the device has its own record of it */ }
}

/**
 * Runs a job on the касов апарат (X/Z report, money in/out, duplicate), records it
 * in Prody and answers with the text to show the seller. Used by „Касов апарат“
 * and by „Край на деня“ (the Z report right after the count).
 */
export async function runDeviceCommand(device: TillDevice, kind: DeviceCommand, amount?: number, onPrinted?: (delayMs?: number) => void): Promise<{ ok: boolean; text: string }> {
  try {
    const r = await runCommand(device.bridge_url, device.printer_id, kind, amount ? { amount } : {})
    void logOperation(device, kind, r.ok, r.ok ? null : r.error ?? null, amount)
    if (r.ok) onPrinted?.(kind === 'zreport' ? 20_000 : 8_000)
    const seeIt = kind === 'xreport' || kind === 'zreport' ? ' След около минута ще го видите и в „Днешният ден“.' : ''
    return {
      ok: r.ok,
      text: r.ok ? `${COMMAND_TEXT[kind]}: готово${amount ? ` (${amount.toFixed(2)} €)` : ''}.${seeIt}` : `${COMMAND_TEXT[kind]}: ${r.error}`,
    }
  } catch (e) {
    return { ok: false, text: e instanceof BridgeError ? e.message : 'Няма връзка с касовия апарат' }
  }
}
