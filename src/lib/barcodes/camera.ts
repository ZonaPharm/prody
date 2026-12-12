/**
 * The barcode reader for cameras on phones that cannot read barcodes themselves
 * (iPhone, most computers): ZXing compiled to WebAssembly, from the package
 * barcode-detector (pinned in package.json). The .wasm file is served from our
 * own site, public/vendor/zxing/, never from a CDN; its name carries the
 * version, so an upgrade needs the new file copied there (a test checks it).
 */
export const ZXING_WASM_VERSION = '3.1.9'
export const ZXING_WASM_FILE = `/vendor/zxing/zxing_reader-${ZXING_WASM_VERSION}.wasm`

/** The kinds of barcodes on our products and labels (EAN-13 above all). */
export const CAMERA_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'] as const
