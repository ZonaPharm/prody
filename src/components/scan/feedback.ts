'use client'

/**
 * What a scan sounds like, so the person hears it without looking:
 *   ok    — one short high beep (counted / added);
 *   done  — two rising beeps (a row is complete);
 *   error — a low buzz three times and a vibration on a phone (wrong product,
 *           one too many, unknown code).
 * Made with Web Audio, no sound files. A key press or a tap has happened
 * before any scan, so the browser lets the page play sound.
 */

export type ScanTone = 'ok' | 'done' | 'warn' | 'error'

let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as any).webkitAudioContext
      if (!AC) return null
      ctx = new AC()
    }
    if (ctx.state === 'suspended') void ctx.resume()
    return ctx
  } catch {
    return null
  }
}

function tone(ac: AudioContext, freq: number, start: number, ms: number, type: OscillatorType, volume: number) {
  const osc = ac.createOscillator()
  const gain = ac.createGain()
  osc.type = type
  osc.frequency.value = freq
  const t0 = ac.currentTime + start
  const t1 = t0 + ms / 1000
  gain.gain.setValueAtTime(0.0001, t0)
  gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.01)
  gain.gain.setValueAtTime(volume, t1 - 0.02)
  gain.gain.exponentialRampToValueAtTime(0.0001, t1)
  osc.connect(gain).connect(ac.destination)
  osc.start(t0)
  osc.stop(t1 + 0.01)
}

export function playScanTone(kind: ScanTone) {
  const ac = audio()
  if (ac) {
    if (kind === 'ok') tone(ac, 1760, 0, 70, 'sine', 0.2)
    else if (kind === 'done') { tone(ac, 1320, 0, 70, 'sine', 0.2); tone(ac, 1980, 0.09, 110, 'sine', 0.2) }
    else if (kind === 'warn') { tone(ac, 660, 0, 120, 'triangle', 0.25); tone(ac, 660, 0.16, 120, 'triangle', 0.25) }
    else { for (let i = 0; i < 3; i++) tone(ac, 196, i * 0.17, 120, 'square', 0.12) }
  }
  if (kind === 'error' || kind === 'warn') {
    try { navigator.vibrate?.(kind === 'error' ? [140, 70, 140, 70, 140] : [120]) } catch { /* not on a computer */ }
  }
}
