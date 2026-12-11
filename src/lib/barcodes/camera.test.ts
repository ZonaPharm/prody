import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ponyfill from 'barcode-detector/ponyfill'
import { ZXING_WASM_FILE, ZXING_WASM_VERSION } from './camera'

// The camera reader loads its .wasm from our own site. If barcode-detector is
// upgraded, the file in public/ must be replaced too, or iPhones stop scanning.
describe('the camera barcode reader', () => {
  it('is served from public/ in the version the package expects', () => {
    expect(ponyfill.ZXING_WASM_VERSION).toBe(ZXING_WASM_VERSION)
    const file = readFileSync(join(process.cwd(), 'public', ZXING_WASM_FILE))
    expect(createHash('sha256').update(file).digest('hex')).toBe(ponyfill.ZXING_WASM_SHA256)
  })
})
