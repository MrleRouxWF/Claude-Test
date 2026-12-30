// The camera inside the app. On Android the camera buttons used to hand over
// to the phone's camera app, and while that was open Android could close the
// browser to free memory: the photo never came back. A camera inside the page
// never leaves the app. Other phones keep the camera app (on an iPhone it opens
// over the page, so nothing is lost), and on Android it's one tap away.

export interface CameraNavigator {
  userAgent: string;
  mediaDevices?: { getUserMedia?: unknown };
}

/** Does this phone take photos with the camera inside the app (Android, over HTTPS)? */
export function inAppCamera(nav: CameraNavigator = navigator, secure: boolean = globalThis.isSecureContext === true): boolean {
  return secure && typeof nav.mediaDevices?.getUserMedia === 'function' && /\bAndroid\b/i.test(nav.userAgent);
}

/**
 * The back camera, as sharp as it goes up to about 1920 px. Asking for a square
 * leaves the shape to the phone (usually 4:3, either way up). Photos are shrunk
 * to 1280 px afterwards (lib/photos.ts), and barcodes read well at this size.
 */
export const CAMERA: MediaStreamConstraints = {
  audio: false,
  video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1920 } },
};

/** Why the camera didn't start, in words for the person holding the phone. */
export function cameraTrouble(e: unknown): string {
  const name = typeof e === 'object' && e !== null && 'name' in e ? String((e as { name: unknown }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'The camera is blocked for this app. Allow it in the browser’s site settings, or use the camera app.';
    case 'NotReadableError':
    case 'AbortError':
      return 'Another app is using the camera. Close it and try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera was found on this phone.';
    default:
      return 'The camera didn’t start. Try again, or use the camera app.';
  }
}

/** The frame the video is showing now, at its full size. */
export function grabFrame(video: HTMLVideoElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A frame as a JPEG, near full quality: it's shrunk and re-encoded afterwards. */
export function frameToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the photo'))), 'image/jpeg', 0.92),
  );
}
