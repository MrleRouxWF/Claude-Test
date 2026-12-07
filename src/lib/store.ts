// One small global store. Screens read slices with useApp(); the merged
// "view" (synced data + logs still waiting in the outbox) comes from useView().
import { useMemo, useSyncExternalStore } from 'react';
import { beerKey } from './normalize';
import type { Beer, DataState, Log, OutboxItem, Profile, Settings, Venue } from './types';
import { emptyData } from './types';

export interface Toast {
  id: number;
  text: string;
  kind: 'info' | 'good' | 'bad';
}

export type Theme = 'system' | 'dark' | 'light';

export interface AppState {
  phase: 'loading' | 'unconfigured' | 'signedOut' | 'ready';
  userId: string | null;
  email: string | null;
  data: DataState;
  outbox: OutboxItem[];
  sync: { busy: boolean; offline: boolean; lastPull: string | null; error: string | null };
  toasts: Toast[];
  updateReady: boolean;
  theme: Theme;
}

let state: AppState = {
  phase: 'loading',
  userId: null,
  email: null,
  data: emptyData(),
  outbox: [],
  sync: { busy: false, offline: false, lastPull: null, error: null },
  toasts: [],
  updateReady: false,
  theme: (localStorage.getItem('beer1000-theme') as Theme) || 'system',
};

const listeners = new Set<() => void>();

export const getState = () => state;

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

let toastId = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 3500) {
  const id = ++toastId;
  setState((s) => ({ toasts: [...s.toasts, { id, text, kind }] }));
  setTimeout(() => setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), ms);
}

export function setTheme(theme: Theme) {
  localStorage.setItem('beer1000-theme', theme);
  setState({ theme });
}

// ------------------------------------------------------------------ view

export interface View {
  settings: Settings | null;
  me: string | null;
  profiles: Profile[];
  profile: Record<string, Profile>;
  beers: Record<string, Beer>;
  venues: Record<string, Venue>;
  /** every live log, newest first, including ones still uploading */
  logs: Log[];
  pendingCount: number;
  failedCount: number;
}

const thumbUrls = new Map<string, string>();

function localThumb(item: OutboxItem): string | undefined {
  const blob = item.thumb ?? item.photo;
  if (!blob) return undefined;
  let url = thumbUrls.get(item.id);
  if (!url) {
    url = URL.createObjectURL(blob);
    thumbUrls.set(item.id, url);
  }
  return url;
}

function releaseThumbs(outbox: OutboxItem[]) {
  const live = new Set(outbox.map((o) => o.id));
  for (const [id, url] of thumbUrls) {
    if (!live.has(id)) {
      URL.revokeObjectURL(url);
      thumbUrls.delete(id);
    }
  }
}

export function buildView(data: DataState, outbox: OutboxItem[], me: string | null): View {
  const beers: Record<string, Beer> = { ...data.beers };
  const venues: Record<string, Venue> = { ...data.venues };
  // a queued edit of a synced log replaces it until the edit uploads
  const edited = new Set(outbox.filter((o) => o.created).map((o) => o.id));
  const logs: Log[] = Object.values(data.logs).filter((l) => !l.deleted_at && !edited.has(l.id));
  const now = new Date().toISOString();

  const beerByKey = new Map<string, Beer>();
  for (const b of Object.values(beers)) if (!b.merged_into) beerByKey.set(b.beer_key, b);

  for (const item of outbox) {
    if (data.logs[item.id] && !item.created) continue; // already synced, outbox not yet cleared
    const p = item.payload;
    // beer
    let beerId: string;
    if ('name' in p.beer && p.beer.name) {
      const key = beerKey(p.beer.brewery, p.beer.name);
      const existing = (p.beer.id && beers[p.beer.id]) || beerByKey.get(key);
      if (existing) beerId = existing.id;
      else {
        beerId = p.beer.id ?? `pending-beer-${item.id}`;
        const virtual: Beer = {
          id: beerId,
          name: p.beer.name,
          brewery: p.beer.brewery,
          style: p.beer.style ?? null,
          abv: p.beer.abv ?? null,
          beer_key: key,
          merged_into: null,
          merged_by: null,
          merged_at: null,
          created_by: item.userId,
          created_at: item.createdAt,
          updated_at: now,
        };
        beers[beerId] = virtual;
        beerByKey.set(key, virtual);
      }
    } else {
      beerId = (p.beer as { id: string }).id;
    }
    // place
    let venueId: string | null = null;
    const v = p.venue;
    if (v && 'home' in v) {
      const home = Object.values(venues).find((x) => x.kind === 'home' && x.created_by === item.userId);
      venueId = home?.id ?? `home-${item.userId}`;
      if (!home) venues[venueId] = virtualVenue(venueId, 'Home', 'home', item, null, null, null);
    } else if (v && 'name' in v) {
      const existing =
        (v.id && venues[v.id]) ||
        Object.values(venues).find((x) => v.osm_id != null && x.osm_type === v.osm_type && x.osm_id === v.osm_id);
      venueId = existing?.id ?? v.id ?? `pending-venue-${item.id}`;
      if (!existing) {
        venues[venueId] = {
          ...virtualVenue(venueId, v.name, v.kind, item, v.lat ?? null, v.lng ?? null, v.address ?? null),
          osm_type: v.osm_type ?? null,
          osm_id: v.osm_id ?? null,
        };
      }
    } else if (v && 'id' in v) {
      venueId = v.id;
    }
    logs.push({
      id: item.id,
      user_id: item.userId,
      beer_id: beerId,
      venue_id: venueId,
      drunk_at: p.drunk_at,
      rating: p.rating,
      volume_ml: p.volume_ml,
      serve: p.serve,
      price_pence: p.price_pence,
      note: p.note,
      photo_path: item.photo ? p.photo_path ?? 'pending' : p.photo_path ?? null,
      thumb_path: p.thumb_path ?? null,
      lat: p.lat,
      lng: p.lng,
      accuracy_m: p.accuracy_m,
      created_at: item.createdAt,
      updated_at: item.createdAt,
      deleted_at: null,
      pending: true,
      failed: !!item.failed,
      local_thumb: localThumb(item),
    });
  }
  releaseThumbs(outbox);

  logs.sort((a, b) => b.drunk_at.localeCompare(a.drunk_at) || b.created_at.localeCompare(a.created_at));
  const profiles = Object.values(data.profiles).sort((a, b) => a.colour_slot - b.colour_slot);
  return {
    settings: data.settings,
    me,
    profiles,
    profile: data.profiles,
    beers,
    venues,
    logs,
    pendingCount: outbox.filter((o) => !o.failed).length,
    failedCount: outbox.filter((o) => o.failed).length,
  };
}

function virtualVenue(
  id: string,
  name: string,
  kind: Venue['kind'],
  item: OutboxItem,
  lat: number | null,
  lng: number | null,
  address: string | null,
): Venue {
  return {
    id,
    name,
    kind,
    osm_type: null,
    osm_id: null,
    lat,
    lng,
    address,
    created_by: item.userId,
    created_at: item.createdAt,
    updated_at: item.createdAt,
  };
}

export function useView(): View {
  const data = useApp((s) => s.data);
  const outbox = useApp((s) => s.outbox);
  const me = useApp((s) => s.userId);
  return useMemo(() => buildView(data, outbox, me), [data, outbox, me]);
}

/** Follow merges to the beer that is still live. */
export function liveBeer(beers: Record<string, Beer>, id: string): Beer | undefined {
  let b = beers[id];
  for (let i = 0; b?.merged_into && i < 20; i++) b = beers[b.merged_into];
  return b;
}
