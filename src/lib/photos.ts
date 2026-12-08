// Phone photos are 3–12 MB; the free tier has 1 GB of storage. Every photo
// is shrunk on the phone to ~120–250 KB (1280 px is still sharp on a phone
// screen) plus a ~20 KB square thumbnail, so a year of ~3,000 logs fits.
// Re-encoding also strips EXIF, so no GPS or camera details leave the phone
// inside the image.

const FULL_EDGE = 1280;
const THUMB_EDGE = 360;

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function sizeOf(src: ImageBitmap | HTMLImageElement) {
  return 'naturalWidth' in src ? { w: src.naturalWidth, h: src.naturalHeight } : { w: src.width, h: src.height };
}

function toBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo'))), 'image/jpeg', quality),
  );
}

async function draw(
  src: ImageBitmap | HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  quality: number,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(dw);
  canvas.height = Math.round(dh);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return toBlob(canvas, quality);
}

/** The photo's pixels, shrunk so the longer edge is at most `maxEdge` (for reading barcodes). */
export async function pixels(file: Blob, maxEdge: number): Promise<ImageData> {
  const src = await decode(file);
  const { w, h } = sizeOf(src);
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas not available');
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  if ('close' in src) src.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export interface Compressed {
  photo: Blob;
  thumb: Blob;
}

export async function compressPhoto(file: Blob): Promise<Compressed> {
  const src = await decode(file);
  const { w, h } = sizeOf(src);
  if (!w || !h) throw new Error('That photo could not be read');
  const scale = Math.min(1, FULL_EDGE / Math.max(w, h));
  const photo = await draw(src, 0, 0, w, h, w * scale, h * scale, 0.8);
  const side = Math.min(w, h);
  const tEdge = Math.min(THUMB_EDGE, side);
  const thumb = await draw(src, (w - side) / 2, (h - side) / 2, side, side, tEdge, tEdge, 0.72);
  if ('close' in src) src.close();
  return { photo, thumb };
}
