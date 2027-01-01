import { useSyncExternalStore } from 'react';
import { screenScroller } from './screen';

export interface Route {
  path: string; // e.g. /beer/abc
  parts: string[]; // ['beer', 'abc']
  query: URLSearchParams;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { path, parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs ?? '') };
}

let current = parse();
const listeners = new Set<() => void>();
window.addEventListener('hashchange', () => {
  current = parse();
  listeners.forEach((l) => l());
  // each screen starts at the top; it scrolls in its frame, never the page (see screen.ts)
  screenScroller()?.scrollTo(0, 0);
  window.scrollTo(0, 0);
});

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function go(path: string) {
  window.location.hash = path;
}

/** Navigate without leaving the current page in the history (after saving a form). */
export function replace(path: string) {
  window.location.replace(`#${path}`);
}

export function back(fallback = '/') {
  if (window.history.length > 1) window.history.back();
  else go(fallback);
}
