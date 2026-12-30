import { describe, expect, it } from 'vitest';
import { cameraTrouble, inAppCamera } from '../../src/lib/camera';

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const SAMSUNG = 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const media = { getUserMedia: () => Promise.resolve() };

describe('which camera a phone uses', () => {
  it('takes photos inside the app on Android, whatever the browser', () => {
    expect(inAppCamera({ userAgent: ANDROID, mediaDevices: media }, true)).toBe(true);
    expect(inAppCamera({ userAgent: SAMSUNG, mediaDevices: media }, true)).toBe(true);
  });

  it('keeps the camera app on iPhones and computers', () => {
    expect(inAppCamera({ userAgent: IPHONE, mediaDevices: media }, true)).toBe(false);
    expect(inAppCamera({ userAgent: MAC, mediaDevices: media }, true)).toBe(false);
  });

  it('keeps the camera app when the browser can’t share the camera', () => {
    expect(inAppCamera({ userAgent: ANDROID }, true)).toBe(false); // no camera access at all
    expect(inAppCamera({ userAgent: ANDROID, mediaDevices: {} }, true)).toBe(false);
    expect(inAppCamera({ userAgent: ANDROID, mediaDevices: media }, false)).toBe(false); // not over HTTPS
  });
});

describe('when the camera won’t start', () => {
  const failure = (name: string) => Object.assign(new Error(name), { name });

  it.each([
    ['NotAllowedError', 'The camera is blocked for this app. Allow it in the browser’s site settings, or use the camera app.'],
    ['SecurityError', 'The camera is blocked for this app. Allow it in the browser’s site settings, or use the camera app.'],
    ['NotReadableError', 'Another app is using the camera. Close it and try again.'],
    ['NotFoundError', 'No camera was found on this phone.'],
    ['TypeError', 'The camera didn’t start. Try again, or use the camera app.'],
  ])('%s says why', (name, text) => {
    expect(cameraTrouble(failure(name))).toBe(text);
  });

  it('copes with something that isn’t an error', () => {
    expect(cameraTrouble(undefined)).toBe('The camera didn’t start. Try again, or use the camera app.');
    expect(cameraTrouble('denied')).toBe('The camera didn’t start. Try again, or use the camera app.');
  });
});
