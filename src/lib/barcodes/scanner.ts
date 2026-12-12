/**
 * Telling a barcode scanner from a person, and a camera from a shaky hand.
 *
 * A USB or Bluetooth scanner is a keyboard: it types the code very fast and
 * presses Enter. It types wherever the cursor is, also into a box for a
 * quantity, where "5901234123457" would become the count. ScanDetector watches
 * every key on the page, wherever it goes, and on Enter says whether the keys
 * before it came at scanner speed; the screen then takes the code as a scan and
 * puts the box back as it was (see useBarcodeScanner).
 *
 * Pure: no DOM here, the times come from the caller.
 */

/** A code worth looking up: printable ASCII, no spaces, 6 or more. Cyrillic words never pass. */
export function isScanCode(text: string): boolean {
  return /^[\x21-\x7e]{6,}$/.test(text)
}

/**
 * The character a key stands for. With a Bulgarian keyboard layout a scanner's
 * letters arrive as Cyrillic (the scanner sends key positions, the computer
 * turns them into letters), so for a non-ASCII key the position is used:
 * KeyA → "A", Digit5 → "5". Keys that type nothing (Shift, arrows) give null.
 */
export function keyChar(key: string, code?: string): string | null {
  if (key.length !== 1) return null
  if (/^[\x21-\x7e]$/.test(key)) return key
  const m = code ? /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code) : null
  if (m) return m[1] ?? m[2] ?? m[3]
  return key
}

export class ScanDetector {
  private chars = ''
  private last = 0

  constructor(
    /** Longest pause between two keys of one scan, ms. */
    private readonly maxGapMs = 60,
    /** Longest pause between the last key and Enter, ms (some Bluetooth scanners wait a little). */
    private readonly enterGapMs = 200,
  ) {}

  /** Would a key at `now` start a new run (nothing collected, or after a pause)? */
  startsRun(now: number): boolean {
    return this.chars === '' || now - this.last > this.maxGapMs
  }

  /**
   * Feed one key (already turned into a character by keyChar, or 'Enter').
   * Returns the scanned code on Enter after a fast run, else null.
   */
  key(key: string | null, now: number): string | null {
    if (key === 'Enter') {
      const code = this.chars
      const late = now - this.last > this.enterGapMs
      this.chars = ''
      return !late && isScanCode(code) ? code : null
    }
    if (key == null) return null
    if (this.chars && now - this.last > this.maxGapMs) this.chars = ''
    this.chars += key
    this.last = now
    return null
  }

  reset() {
    this.chars = ''
  }
}

/**
 * A camera sees the same barcode in every frame while it is held in front of
 * it. Count it once; the same code counts again only after it was out of
 * sight for a moment (the next box of the same product), so a still hand does
 * not count ten pieces.
 */
export class RepeatGuard {
  private code = ''
  private lastAt = -Infinity

  constructor(private readonly quietMs = 800) {}

  /** Called for every frame that shows a code; true when this one should count. */
  seen(code: string, now: number): boolean {
    const fire = code !== this.code || now - this.lastAt > this.quietMs
    this.code = code
    this.lastAt = now
    return fire
  }
}
