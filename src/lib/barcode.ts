// Reading a barcode from a photo of a can or bottle. Phones whose browser
// can do it (Chrome on Android) use the built-in BarcodeDetector; the rest
// (iPhones) load a ZXing decoder (about 1 MB, fetched once, on the first scan).
import { validBarcode } from './off';
import { pixels } from './photos';

interface NativeDetector {
  detect(image: ImageBitmapSource): Promise<Array<{ rawValue: string; format: string }>>;
}
type DetectorClass = {
  new (opts: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
};

const RETAIL = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];

async function nativeDetector(): Promise<NativeDetector | null> {
  const Detector = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  try {
    const supported = (await Detector.getSupportedFormats?.()) ?? RETAIL;
    const formats = RETAIL.filter((f) => supported.includes(f));
    return formats.length ? new Detector({ formats }) : null;
  } catch {
    return null;
  }
}

/** UPC-E is a squeezed UPC-A: product databases list the full 12 digits. */
export function expandUpcE(code: string): string {
  if (!/^[01]\d{7}$/.test(code)) return code;
  const [ns, d1, d2, d3, d4, d5, d6, check] = [...code];
  let body: string;
  if ('012'.includes(d6)) body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  return `${ns}${body}${check}`;
}

/** The first retail barcode (EAN/UPC) in the photo, or null if none could be read. */
export async function readBarcode(photo: Blob): Promise<string | null> {
  const found: Array<{ text: string; upcE: boolean }> = [];
  // a 12-megapixel photo is slow to search; a barcode is still readable at 1600 px
  const image = await pixels(photo, 1600);
  const native = await nativeDetector();
  if (native) {
    try {
      for (const r of await native.detect(image)) found.push({ text: r.rawValue, upcE: r.format === 'upc_e' });
    } catch {
      /* fall through to ZXing */
    }
  }
  if (!found.length) {
    const [{ prepareZXingModule, readBarcodes }, { default: wasmUrl }] = await Promise.all([
      import('zxing-wasm/reader'),
      import('zxing-wasm/reader/zxing_reader.wasm?url'),
    ]);
    // load the decoder from this site, not from a CDN
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
    const results = await readBarcodes(image, { formats: ['EANUPC'], tryHarder: true, maxNumberOfSymbols: 4 });
    for (const r of results) if (r.isValid) found.push({ text: r.text, upcE: r.format === 'UPCE' });
  }
  for (const r of found) {
    const code = r.upcE ? expandUpcE(r.text) : r.text;
    if (validBarcode(code)) return code;
  }
  return null;
}
