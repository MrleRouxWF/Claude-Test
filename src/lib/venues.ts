// Working out which pub you're in. Phone GPS indoors is often 20–100 m out
// and town centres have several pubs inside that, so this never silently
// guesses: it ranks candidates and pre-selects the best one for a one-tap fix.
import type { Log, Venue, VenueKind } from './types';

export interface Position {
  lat: number;
  lng: number;
  accuracy: number;
}

export interface OsmPlace {
  osm_type: 'node' | 'way' | 'relation';
  osm_id: number;
  name: string;
  kind: VenueKind;
  lat: number;
  lng: number;
  address: string | null;
}

export interface Candidate {
  key: string;
  name: string;
  kind: VenueKind;
  lat: number;
  lng: number;
  address: string | null;
  distance: number;
  score: number;
  venue?: Venue; // already in the group's list
  osm?: OsmPlace; // from OpenStreetMap
  usedCount: number;
  isCurrent: boolean;
}

export function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// The position sent to the map services is rounded to 4 decimal places
// (about 10 m): plenty for a search at least 250 m wide.
export function overpassQuery(lat: number, lng: number, radius: number): string {
  const a = `(around:${Math.round(radius)},${lat.toFixed(4)},${lng.toFixed(4)})`;
  // A small declared timeout and memory size make a busy server likelier to
  // take the query (it turns away queries it can't fit in).
  return `[out:json][timeout:10][maxsize:67108864];
(
  nwr${a}["amenity"~"^(pub|bar|biergarten|nightclub|restaurant|social_club|events_venue)$"]["name"];
  nwr${a}["craft"="brewery"]["name"];
  nwr${a}["microbrewery"="yes"]["name"];
  nwr${a}["club"]["name"];
  nwr${a}["shop"~"^(alcohol|beverages|wine)$"]["name"];
  nwr${a}["tourism"="hotel"]["name"];
);
out center tags 60;`;
}

export function osmKind(tags: Record<string, string>): VenueKind {
  const amenity = tags.amenity;
  if (amenity === 'pub') return 'pub';
  if (amenity === 'bar' || amenity === 'biergarten') return 'bar';
  if (tags.craft === 'brewery' || tags.microbrewery === 'yes') return 'brewery';
  if (amenity === 'nightclub' || amenity === 'social_club' || tags.club) return 'club';
  if (amenity === 'restaurant') return 'restaurant';
  if (tags.shop) return 'shop';
  if (tags.tourism === 'hotel') return 'hotel';
  return 'other';
}

export function osmAddress(tags: Record<string, string>): string | null {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const town = tags['addr:city'] || tags['addr:town'] || tags['addr:village'] || tags['addr:suburb'];
  const s = [street, town].filter(Boolean).join(', ');
  return s || null;
}

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

interface OverpassAnswer {
  elements?: OverpassElement[];
  remark?: string;
}

export function parseOverpass(json: OverpassAnswer): OsmPlace[] {
  const out: OsmPlace[] = [];
  for (const el of json.elements ?? []) {
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const name = el.tags?.name?.trim();
    if (lat == null || lng == null || !name) continue;
    out.push({
      osm_type: el.type,
      osm_id: el.id,
      name,
      kind: osmKind(el.tags ?? {}),
      lat,
      lng,
      address: osmAddress(el.tags ?? {}),
    });
  }
  return out;
}

// ---------------------------------------------------------------- photon

/** A source that answered, but not usefully. The message is for people. */
class SourceFailure extends Error {}

// Photon (komoot's search over OpenStreetMap) files each place under one main
// tag. These are the ones the Overpass query asks for.
const PHOTON_KINDS: Record<string, VenueKind> = {
  'amenity:pub': 'pub',
  'amenity:bar': 'bar',
  'amenity:biergarten': 'bar',
  'craft:brewery': 'brewery',
  'amenity:nightclub': 'club',
  'amenity:social_club': 'club',
  'amenity:restaurant': 'restaurant',
  'shop:alcohol': 'shop',
  'shop:beverages': 'shop',
  'shop:wine': 'shop',
  'tourism:hotel': 'hotel',
};
const PHOTON_TYPES: Record<string, OsmPlace['osm_type']> = { N: 'node', W: 'way', R: 'relation' };

export function photonUrl(base: string, lat: number, lng: number, radius: number): string {
  const q = new URLSearchParams({ lat: lat.toFixed(4), lon: lng.toFixed(4), radius: (radius / 1000).toFixed(2), limit: '40' });
  for (const tag of Object.keys(PHOTON_KINDS)) q.append('osm_tag', tag);
  return `${base}?${q}`;
}

interface PhotonFeature {
  geometry?: { coordinates?: number[] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    locality?: string;
    district?: string;
  };
}

/** Photon results as places, with the same OpenStreetMap ids Overpass gives. */
export function parsePhoton(json: unknown): OsmPlace[] {
  const features = (json as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) throw new SourceFailure('unexpected answer');
  const out: OsmPlace[] = [];
  let otherKinds = 0;
  for (const f of features as (PhotonFeature | null)[]) {
    const p = f?.properties ?? {};
    const kind = PHOTON_KINDS[`${p.osm_key}:${p.osm_value}`];
    if (!kind) {
      otherKinds++;
      continue;
    }
    const [lng, lat] = f?.geometry?.coordinates ?? [];
    const osmType = PHOTON_TYPES[p.osm_type ?? ''];
    const name = p.name?.trim();
    if (!osmType || typeof p.osm_id !== 'number' || typeof lat !== 'number' || typeof lng !== 'number' || !name) continue;
    const street = [p.housenumber, p.street].filter(Boolean).join(' ');
    const address = [street, p.city || p.locality || p.district].filter(Boolean).join(', ') || null;
    out.push({ osm_type: osmType, osm_id: p.osm_id, name, kind, lat, lng, address });
  }
  // nothing but other kinds of place: the server ignored the filter
  if (otherKinds > 0 && !out.length) throw new SourceFailure('unexpected answer');
  return out;
}

// ---------------------------------------------------------------- sources

// Nearby places come from OpenStreetMap through free public services, none of
// which needs a key. They are often overloaded (in late 2026 the main Overpass
// server failed most requests for weeks), so the app never relies on one: see
// fetchOsmPlaces.
export interface PlaceSource {
  /** shown with the reason when every source fails */
  name: string;
  /** how long to wait for this source before giving up on it */
  timeoutMs: number;
  load(pos: Position, radius: number, signal: AbortSignal): Promise<OsmPlace[]>;
}

async function getJson(url: string, init: RequestInit & { signal: AbortSignal }): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    if (init.signal.aborted) throw e;
    throw new SourceFailure('couldn’t connect');
  }
  if (!res.ok) throw new SourceFailure(res.status === 429 ? 'busy (429)' : `error ${res.status}`);
  try {
    return await res.json();
  } catch (e) {
    if (init.signal.aborted) throw e;
    throw new SourceFailure('unreadable answer');
  }
}

export function overpassSource(name: string, url: string): PlaceSource {
  return {
    name,
    timeoutMs: 12_000,
    async load(pos, radius, signal) {
      const body = new URLSearchParams({ data: overpassQuery(pos.lat, pos.lng, radius) });
      const json = ((await getJson(url, { method: 'POST', body, signal })) ?? {}) as OverpassAnswer;
      // A query that runs out of time or memory still answers 200, with a
      // remark and no (or only some) places: that isn't "nothing nearby".
      if (/runtime error/i.test(String(json.remark ?? ''))) throw new SourceFailure('gave up (busy)');
      return parseOverpass(json);
    },
  };
}

export function photonSource(name: string, url: string): PlaceSource {
  return {
    name,
    timeoutMs: 8_000,
    async load(pos, radius, signal) {
      return parsePhoton(await getJson(photonUrl(url, pos.lat, pos.lng, radius), { signal }));
    },
  };
}

/** In the order they're asked. */
export const PLACE_SOURCES: PlaceSource[] = [
  overpassSource('overpass-api.de', 'https://overpass-api.de/api/interpreter'),
  photonSource('photon.komoot.io', 'https://photon.komoot.io/reverse'),
  overpassSource('overpass.private.coffee', 'https://overpass.private.coffee/api/interpreter'),
];

/** Every source failed. `reasons` has one line per source, e.g. "overpass-api.de: error 502". */
export class NoPlacesError extends Error {
  constructor(readonly reasons: string[]) {
    super(`No map service answered (${reasons.join('; ')})`);
    this.name = 'NoPlacesError';
  }
}

/**
 * Nearby places from whichever source answers first. Sources are asked in
 * order: the next one starts as soon as one fails, or alongside it once it has
 * had `hedgeMs` without answering. The first good answer wins and stops the
 * rest; if none comes, the error says why for each source.
 */
export function fetchOsmPlaces(pos: Position, signal?: AbortSignal, sources = PLACE_SOURCES, hedgeMs = 3000): Promise<OsmPlace[]> {
  const radius = Math.min(Math.max(250, pos.accuracy + 100), 800);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const running = new Set<AbortController>();
    const reasons: string[] = [];
    let started = 0;
    let failed = 0;
    let settled = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;

    function settle() {
      settled = true;
      clearTimeout(hedge);
      signal?.removeEventListener('abort', onAbort);
      for (const c of running) c.abort();
    }
    function onAbort() {
      if (settled) return;
      settle();
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    function startNext() {
      clearTimeout(hedge);
      if (settled || started >= sources.length) return;
      const i = started++;
      const source = sources[i];
      const ctrl = new AbortController();
      running.add(ctrl);
      const timer = setTimeout(() => ctrl.abort(), source.timeoutMs);
      const done = () => {
        clearTimeout(timer);
        running.delete(ctrl);
      };
      source.load(pos, radius, ctrl.signal).then(
        (places) => {
          done();
          if (settled) return;
          settle();
          resolve(places);
        },
        (e: unknown) => {
          done();
          if (settled) return;
          const why = ctrl.signal.aborted ? 'no answer in time' : e instanceof SourceFailure ? e.message : 'unexpected answer';
          reasons[i] = `${source.name}: ${why}`;
          failed++;
          if (failed === sources.length) {
            settle();
            reject(new NoPlacesError(reasons));
          } else if (failed === started) {
            startNext(); // nothing else is still trying
          }
        },
      );
      if (started < sources.length) hedge = setTimeout(startNext, hedgeMs);
    }

    signal?.addEventListener('abort', onAbort);
    startNext();
  });
}

const KIND_PENALTY: Record<VenueKind, number> = {
  pub: 0,
  bar: 0,
  brewery: 0,
  club: 25,
  restaurant: 40,
  hotel: 40,
  other: 30,
  shop: 60,
  home: 0,
};

export interface RankInput {
  position: Position | null;
  osm: OsmPlace[];
  venues: Venue[];
  logs: Log[];
  userId: string;
  now?: number;
}

/**
 * Merge the group's saved places with OpenStreetMap results, score them
 * (distance + a penalty for unlikely kinds − a bonus for places you use)
 * and return best first. `selected` is only set when confident.
 */
export function rankCandidates(input: RankInput): { candidates: Candidate[]; selected: Candidate | null } {
  const { position, osm, venues, logs, userId } = input;
  const now = input.now ?? Date.now();

  const useCount = new Map<string, number>();
  for (const l of logs) if (l.venue_id) useCount.set(l.venue_id, (useCount.get(l.venue_id) ?? 0) + 1);

  // "still in the same pub": my latest log in the last 4 hours
  const mine = logs
    .filter((l) => l.user_id === userId && l.venue_id && now - Date.parse(l.drunk_at) < 4 * 3_600_000)
    .sort((a, b) => Date.parse(b.drunk_at) - Date.parse(a.drunk_at))[0];
  const currentVenueId = mine?.venue_id ?? null;

  const byOsm = new Map<string, Venue>();
  for (const v of venues) if (v.osm_type && v.osm_id != null) byOsm.set(`${v.osm_type}/${v.osm_id}`, v);

  const out = new Map<string, Candidate>();
  const add = (c: Omit<Candidate, 'score' | 'distance'> & { distance?: number }) => {
    const distance = c.distance ?? (position ? haversine(position.lat, position.lng, c.lat, c.lng) : Infinity);
    out.set(c.key, { ...c, distance, score: 0 });
  };

  for (const p of osm) {
    const saved = byOsm.get(`${p.osm_type}/${p.osm_id}`);
    add({
      key: saved ? `v:${saved.id}` : `o:${p.osm_type}/${p.osm_id}`,
      name: saved?.name ?? p.name,
      kind: saved?.kind ?? p.kind,
      lat: p.lat,
      lng: p.lng,
      address: saved?.address ?? p.address,
      venue: saved,
      osm: saved ? undefined : p,
      usedCount: saved ? useCount.get(saved.id) ?? 0 : 0,
      isCurrent: !!saved && saved.id === currentVenueId,
    });
  }

  for (const v of venues) {
    if (v.kind === 'home' || v.lat == null || v.lng == null || out.has(`v:${v.id}`)) continue;
    const near = position ? haversine(position.lat, position.lng, v.lat, v.lng) <= Math.max(400, position.accuracy + 150) : false;
    if (!near && v.id !== currentVenueId) continue;
    add({
      key: `v:${v.id}`,
      name: v.name,
      kind: v.kind,
      lat: v.lat,
      lng: v.lng,
      address: v.address,
      venue: v,
      usedCount: useCount.get(v.id) ?? 0,
      isCurrent: v.id === currentVenueId,
    });
  }

  const candidates = [...out.values()].map((c) => {
    let score = (Number.isFinite(c.distance) ? c.distance : 5000) + KIND_PENALTY[c.kind];
    if (c.usedCount > 0) score -= 30;
    if (c.isCurrent && (!position || c.distance < 300)) score -= 250;
    return { ...c, score };
  });
  candidates.sort((a, b) => a.score - b.score);

  const [best, second] = candidates;
  let selected: Candidate | null = null;
  if (best) {
    const stillHere = best.isCurrent && (!position || best.distance < 300);
    const reach = position ? Math.max(100, position.accuracy * 1.5) : 0;
    // Two likely places about as close as each other: GPS can't tell them
    // apart (indoors it is often 20–100 m out), so ask rather than guess.
    // A wrong first pick would also stick, through `isCurrent`.
    const margin = position ? Math.max(25, position.accuracy * 0.5) : 0;
    const clearWinner = !second || second.score - best.score >= margin;
    if (stillHere || (position && best.distance <= reach && clearWinner)) selected = best;
  }
  return { candidates: candidates.slice(0, 12), selected };
}

export function getPosition(timeoutMs = 12_000): Promise<Position> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('This phone has no location service'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === e.PERMISSION_DENIED ? 'Location permission is off' : 'Could not get your location')),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

export function distanceText(m: number): string {
  if (!Number.isFinite(m)) return '';
  if (m < 1000) return `${Math.round(m / 5) * 5} m`;
  return `${(m / 1000).toFixed(1)} km`;
}
