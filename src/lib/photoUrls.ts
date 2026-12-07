// Photos live in a private bucket, so <img> needs short-lived signed URLs.
// They're signed in batches and kept for a week; the service worker caches
// the image bytes by path, so each photo downloads once per phone.
import { sb } from './config';

const TTL_S = 7 * 24 * 3600;
const cache = new Map<string, { url: string; exp: number }>();
const waiting = new Map<string, Array<(url: string | null) => void>>();
let timer: ReturnType<typeof setTimeout> | null = null;

try {
  const saved = JSON.parse(localStorage.getItem('beer1000-signed') ?? '{}') as Record<string, { url: string; exp: number }>;
  const now = Date.now();
  for (const [k, v] of Object.entries(saved)) if (v.exp - now > 3_600_000) cache.set(k, v);
} catch {
  /* ignore */
}

function persist() {
  const obj: Record<string, { url: string; exp: number }> = {};
  for (const [k, v] of cache) obj[k] = v;
  try {
    localStorage.setItem('beer1000-signed', JSON.stringify(obj));
  } catch {
    /* storage full: fine, URLs just get re-signed */
  }
}

async function flush() {
  timer = null;
  const paths = [...waiting.keys()];
  const callbacks = new Map(waiting);
  waiting.clear();
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    try {
      const { data, error } = await sb().storage.from('photos').createSignedUrls(chunk, TTL_S);
      if (error) throw error;
      for (const row of data ?? []) {
        if (!row.path) continue;
        if (row.signedUrl) cache.set(row.path, { url: row.signedUrl, exp: Date.now() + TTL_S * 1000 });
        callbacks.get(row.path)?.forEach((cb) => cb(row.signedUrl || null));
        callbacks.delete(row.path);
      }
    } catch {
      /* offline: leave them unresolved */
    }
    for (const p of chunk) callbacks.get(p)?.forEach((cb) => cb(null));
  }
  persist();
}

export function signedUrl(path: string): Promise<string | null> {
  const hit = cache.get(path);
  if (hit && hit.exp - Date.now() > 3_600_000) return Promise.resolve(hit.url);
  return new Promise((resolve) => {
    waiting.set(path, [...(waiting.get(path) ?? []), resolve]);
    if (!timer) timer = setTimeout(flush, 30);
  });
}

export function cachedUrl(path: string): string | null {
  const hit = cache.get(path);
  return hit && hit.exp - Date.now() > 3_600_000 ? hit.url : null;
}
