// Working out which pub you're in. Phone GPS indoors is often 20–100 m out
// and town centres have several pubs inside that, so this never silently
// guesses: it ranks candidates and pre-selects the best one for a one-tap fix.
import { normText } from './normalize';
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
  /** the map's copy of a group place typed in by hand: picking it links the two (migration 0004) */
  link?: OsmPlace;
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

// ---------------------------------------------------------------- places typed in by hand

/** How far the map's copy of a place typed in by hand may be from where it was pinned. */
export const SAME_PLACE_M = 150;

/** A place's name for matching: case, accents, punctuation, "&"/"and" and "The" don't count. */
export function placeNameKey(name: string): string {
  return normText(name).replace(/^the /, '').replace(/ the$/, '');
}

const osmKey = (p: { osm_type: string; osm_id: number }) => `${p.osm_type}/${p.osm_id}`;

/**
 * The group's places that were typed in by hand (no map link), matched to the
 * map's copy of them, by the map place's `type/id`. A match needs the same name
 * (placeNameKey) and, for a place pinned where a phone was, the map's copy
 * within SAME_PLACE_M of the pin (closest pairs first, one to one). A place
 * typed in with no pin has only its name to go on, so it's matched only when
 * no other group place has that name and the map list holds just one place
 * called that. Picking a match links the venue to the map (migration 0004), so
 * the same pub isn't listed, and kept, twice.
 */
export function typedPlaceMatches(places: OsmPlace[], venues: Venue[]): Map<string, Venue> {
  const out = new Map<string, Venue>();
  const typed = venues.filter((v) => v.kind !== 'home' && v.osm_id == null);
  if (!typed.length || !places.length) return out;

  const linked = new Set(venues.filter((v) => v.osm_type && v.osm_id != null).map((v) => `${v.osm_type}/${v.osm_id}`));
  const mapByName = new Map<string, OsmPlace[]>();
  const seen = new Set<string>();
  for (const p of places) {
    const k = osmKey(p);
    const name = placeNameKey(p.name);
    if (!name || linked.has(k) || seen.has(k)) continue;
    seen.add(k);
    mapByName.set(name, [...(mapByName.get(name) ?? []), p]);
  }
  const namesUsed = new Map<string, number>();
  for (const v of venues) if (v.kind !== 'home') namesUsed.set(placeNameKey(v.name), (namesUsed.get(placeNameKey(v.name)) ?? 0) + 1);

  // pinned: the closest pairs within reach, each venue and map place used once
  const pairs: Array<{ v: Venue; p: OsmPlace; d: number }> = [];
  for (const v of typed) {
    if (v.lat == null || v.lng == null) continue;
    for (const p of mapByName.get(placeNameKey(v.name)) ?? []) {
      const d = haversine(v.lat, v.lng, p.lat, p.lng);
      if (d <= SAME_PLACE_M) pairs.push({ v, p, d });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const done = new Set<string>();
  for (const { v, p } of pairs) {
    if (done.has(v.id) || out.has(osmKey(p))) continue;
    out.set(osmKey(p), v);
    done.add(v.id);
  }

  // no pin: the name alone, only when it can't be anywhere else
  for (const v of typed) {
    if (v.lat != null && v.lng != null) continue;
    const name = placeNameKey(v.name);
    const same = mapByName.get(name) ?? [];
    if (!name || namesUsed.get(name) !== 1 || same.length !== 1 || out.has(osmKey(same[0]))) continue;
    out.set(osmKey(same[0]), v);
  }
  return out;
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

/**
 * A source that answered, but not usefully. The message is for people.
 * `again`: it was turned away at the door (busy, or the connection dropped),
 * so one more try a moment later is worth it. `status`: the HTTP status, if any.
 */
export class SourceFailure extends Error {
  constructor(
    message: string,
    readonly again = false,
    readonly status?: number,
  ) {
    super(message);
  }
}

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

/**
 * Photon results as places, with the same OpenStreetMap ids Overpass gives.
 * `strict`: only other kinds of place means the server ignored the filter, so
 * the answer can't be trusted to say what's nearby (a search by name just
 * keeps the places it knows).
 */
export function parsePhoton(json: unknown, strict = true): OsmPlace[] {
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
  if (strict && otherKinds > 0 && !out.length) throw new SourceFailure('unexpected answer');
  return out;
}

// ---------------------------------------------------------------- sources

// Nearby places come from OpenStreetMap through free public services, none of
// which needs a key. They are often overloaded (in late 2026 the main Overpass
// server failed most requests for weeks), so the app never relies on one: see
// fetchOsmPlaces. Private.coffee's Overpass server (formerly
// overpass.kumi.systems) was dropped in December 2026: asked from the app, it
// only ever sent back something that wasn't an Overpass answer.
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
    throw new SourceFailure('couldn’t connect', true);
  }
  // 502/503/504: the server turned the query away without running it (Overpass
  // does this when every slot is taken), so a second try soon often gets in.
  // 429 is a rate limit: asking again quickly only gets a phone blocked.
  if (!res.ok) throw new SourceFailure(res.status === 429 ? 'busy (429)' : `error ${res.status}`, [502, 503, 504].includes(res.status), res.status);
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
];

/** How far around the phone to look: wider when the fix is poor. */
export function searchRadius(pos: Position): number {
  return Math.min(Math.max(250, pos.accuracy + 100), 800);
}

/** Every source failed. `reasons` has one line per source, e.g. "overpass-api.de: error 502 (twice)". */
export class NoPlacesError extends Error {
  constructor(readonly reasons: string[]) {
    super(`No map service answered (${reasons.join('; ')})`);
    this.name = 'NoPlacesError';
  }
}

/**
 * Nearby places from whichever source answers first. Sources are asked in
 * order: the next one starts as soon as nothing else is still trying, or
 * alongside a slow one once it has had `hedgeMs`. A source that turned the
 * query away (see SourceFailure) is asked once more `retryMs` later, while the
 * others carry on. The first good answer wins and stops the rest; if none
 * comes, the error says why for each source.
 */
export function fetchOsmPlaces(
  pos: Position,
  signal?: AbortSignal,
  sources = PLACE_SOURCES,
  hedgeMs = 3000,
  retryMs = 2000,
): Promise<OsmPlace[]> {
  const radius = searchRadius(pos);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const running = new Set<AbortController>();
    const retries = new Set<ReturnType<typeof setTimeout>>();
    const firstWhy: string[] = [];
    const reasons: string[] = [];
    let next = 0; // the first source not yet asked
    let settled = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;

    function settle() {
      settled = true;
      clearTimeout(hedge);
      for (const t of retries) clearTimeout(t);
      signal?.removeEventListener('abort', onAbort);
      for (const c of running) c.abort();
    }
    function onAbort() {
      if (settled) return;
      settle();
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    }
    function ask(i: number, again: boolean) {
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
          const timedOut = ctrl.signal.aborted;
          const why = timedOut ? 'no answer in time' : e instanceof SourceFailure ? e.message : 'unexpected answer';
          if (!again) firstWhy[i] = why;
          const told = !again ? why : why === firstWhy[i] ? `${why} (twice)` : `${firstWhy[i]}, then ${why}`;
          reasons[i] = `${source.name}: ${told}`;
          if (!again && !timedOut && e instanceof SourceFailure && e.again) {
            const t = setTimeout(() => {
              retries.delete(t);
              if (!settled) ask(i, true);
            }, retryMs);
            retries.add(t);
          }
          if (!running.size) startNext(); // nothing else is still trying
          if (!running.size && !retries.size) {
            settle();
            reject(new NoPlacesError(reasons.filter(Boolean)));
          }
        },
      );
    }
    function startNext() {
      clearTimeout(hedge);
      if (settled || next >= sources.length) return;
      ask(next++, false);
      if (next < sources.length) hedge = setTimeout(startNext, hedgeMs);
    }

    signal?.addEventListener('abort', onAbort);
    startNext();
  });
}

// ---------------------------------------------------------------- finding a place by name or postcode

// For a place that isn't around the phone (a beer logged the next day, say).
// Both are asked only on a tap, never as you type.

/** `getJson` with a time limit: running out of time is a failure, not a cancel. */
async function getJsonWithin(url: string, ms: number, outer?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (outer?.aborted) ctrl.abort();
  outer?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await getJson(url, { signal: ctrl.signal });
  } catch (e) {
    if (outer?.aborted || !ctrl.signal.aborted || e instanceof SourceFailure) throw e;
    throw new SourceFailure('no answer in time');
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

/** A full UK postcode however it's typed ("ls63he"), written the usual way ("LS6 3HE"); otherwise null. */
export function asPostcode(text: string): string | null {
  const m = text.toUpperCase().replace(/\s+/g, '').match(/^([A-Z]{1,2}[0-9][A-Z0-9]?)([0-9][A-Z]{2})$/);
  return m ? `${m[1]} ${m[2]}` : null;
}

export const POSTCODES_IO = 'https://api.postcodes.io/postcodes/';

export interface PostcodeSpot {
  postcode: string;
  lat: number;
  lng: number;
}

/**
 * Where a UK postcode is, from postcodes.io (free, no key, open data from the
 * ONS). Null when it isn't a postcode in use, or has no location.
 */
export async function findPostcode(postcode: string, signal?: AbortSignal, base = POSTCODES_IO): Promise<PostcodeSpot | null> {
  let json: unknown;
  try {
    json = await getJsonWithin(base + encodeURIComponent(postcode), 8_000, signal);
  } catch (e) {
    if (e instanceof SourceFailure && e.status === 404) return null;
    throw e;
  }
  const r = (json as { result?: { postcode?: unknown; latitude?: unknown; longitude?: unknown } } | null)?.result;
  if (!r || typeof r.latitude !== 'number' || typeof r.longitude !== 'number') return null;
  return { postcode: typeof r.postcode === 'string' ? r.postcode : postcode, lat: r.latitude, lng: r.longitude };
}

export const PHOTON_SEARCH = 'https://photon.komoot.io/api';

/**
 * Photon's search for the kinds of place the app knows. Places nearer the
 * phone come first when its position is known; it's sent to 2 decimal places
 * (about a kilometre), as that's all ranking needs.
 */
export function photonSearchUrl(base: string, query: string, near: Position | null): string {
  const q = new URLSearchParams({ q: query.trim().slice(0, 100), limit: '15' });
  if (near) {
    q.set('lat', near.lat.toFixed(2));
    q.set('lon', near.lng.toFixed(2));
  }
  for (const tag of Object.keys(PHOTON_KINDS)) q.append('osm_tag', tag);
  return `${base}?${q}`;
}

/** Places on the map called something like `query` ("The Crown", "Crown Headingley"). */
export async function searchPlacesByName(query: string, near: Position | null, signal?: AbortSignal, base = PHOTON_SEARCH): Promise<OsmPlace[]> {
  return parsePhoton(await getJsonWithin(photonSearchUrl(base, query, near), 10_000, signal), false);
}

/**
 * Places a search found, as rows for the place list, in the order found. One
 * the group already has shows as the group's place. `from`: where distances
 * are measured from, if anywhere.
 */
export function placeCandidates(places: OsmPlace[], venues: Venue[], from: Position | null): Candidate[] {
  const byOsm = new Map<string, Venue>();
  for (const v of venues) if (v.osm_type && v.osm_id != null) byOsm.set(`${v.osm_type}/${v.osm_id}`, v);
  const typed = typedPlaceMatches(places, venues);
  const out = new Map<string, Candidate>();
  for (const p of places) {
    const linked = byOsm.get(osmKey(p));
    const saved = linked ?? typed.get(osmKey(p));
    const key = saved ? `v:${saved.id}` : `o:${osmKey(p)}`;
    if (out.has(key)) continue;
    out.set(key, {
      key,
      name: saved?.name ?? p.name,
      kind: saved?.kind ?? p.kind,
      lat: p.lat,
      lng: p.lng,
      address: saved?.address ?? p.address,
      venue: saved,
      osm: saved ? undefined : p,
      link: saved && !linked ? p : undefined,
      distance: from ? haversine(from.lat, from.lng, p.lat, p.lng) : Infinity,
      score: 0,
      usedCount: 0,
      isCurrent: false,
    });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- is the phone there?

/** A beer from this long ago can still be where the phone is: a pub session runs for hours. */
export const HERE_MS = 4 * 3_600_000;
/** A place typed in by hand has no position to check, so only a beer from about now counts. */
export const HERE_TYPED_MS = 30 * 60_000;

/** How far from the phone a place can be and still be where the phone is. */
export function phoneReach(pos: Position): number {
  return Math.max(150, pos.accuracy * 1.5);
}

/** Whether a beer at `drunkAt` (ms) is recent enough to have been drunk where the phone is now. */
export function beerIsRecent(drunkAt: number, now = Date.now()): boolean {
  return drunkAt >= now - HERE_MS && drunkAt <= now + 5 * 60_000;
}

/**
 * Whether the phone's position says where a beer was drunk: the beer is from
 * the last few hours and the place is within reach of the phone. `'typed'` is
 * a place typed in by hand: it has no position of its own, so only a beer from
 * about now counts. Only then is the phone's position saved with the log (and
 * a typed place pinned there), and the places found around the phone shared
 * with the group. A beer from yesterday, logged at home, must never save the
 * home's position.
 */
export function phoneIsAt(
  place: { lat: number | null; lng: number | null } | 'typed',
  pos: Position | null,
  drunkAt: number,
  now = Date.now(),
): boolean {
  if (!pos || !beerIsRecent(drunkAt, now)) return false;
  if (place === 'typed') return drunkAt >= now - HERE_TYPED_MS;
  if (place.lat == null || place.lng == null) return false;
  return haversine(pos.lat, pos.lng, place.lat, place.lng) <= phoneReach(pos);
}

// ---------------------------------------------------------------- remembered places

// Places the map services found are kept on this phone, so that when every
// service fails the place sheet still lists the pubs found near there before.
// Only the places are kept (where the pubs are), never where the phone was:
// the app promises a home's location is never saved.
const PLACE_MEMORY = 'beer1000-places';
const KEEP_MS = 90 * 24 * 3600_000;
const KEEP_MAX = 1500;

export type PlaceMemory = Record<string, OsmPlace & { seen: number }>;

const placeKey = (p: OsmPlace) => `${p.osm_type}/${p.osm_id}`;

/** `memory` with `found` added (or refreshed), minus places not seen for 90 days; the most recently seen 1,500 at most. */
export function rememberPlaces(memory: PlaceMemory, found: OsmPlace[], now: number): PlaceMemory {
  const all: PlaceMemory = { ...memory };
  for (const p of found) all[placeKey(p)] = { ...p, seen: now };
  const kept = Object.entries(all)
    .filter(([, p]) => now - p.seen <= KEEP_MS)
    .sort((a, b) => b[1].seen - a[1].seen)
    .slice(0, KEEP_MAX);
  return Object.fromEntries(kept);
}

/** Remembered places within the search radius of `pos`. */
export function placesNear(memory: PlaceMemory, pos: Position, now: number): OsmPlace[] {
  const radius = searchRadius(pos);
  const out: OsmPlace[] = [];
  for (const { seen, ...place } of Object.values(memory)) {
    if (now - seen <= KEEP_MS && haversine(pos.lat, pos.lng, place.lat, place.lng) <= radius) out.push(place);
  }
  return out;
}

const OSM_TYPES: readonly unknown[] = ['node', 'way', 'relation'];
const PLACE_KINDS: readonly unknown[] = ['pub', 'bar', 'brewery', 'restaurant', 'club', 'shop', 'hotel', 'other'];

/** A whole place, as kept on the phone or sent by the group's list. */
function isPlace(p: unknown): p is OsmPlace {
  const q = p as Partial<OsmPlace> | null;
  return (
    !!q &&
    typeof q === 'object' &&
    OSM_TYPES.includes(q.osm_type) &&
    typeof q.osm_id === 'number' &&
    typeof q.name === 'string' &&
    q.name.trim() !== '' &&
    PLACE_KINDS.includes(q.kind) &&
    Number.isFinite(q.lat) &&
    Number.isFinite(q.lng) &&
    (q.address == null || typeof q.address === 'string')
  );
}

/** What was stored, minus anything that isn't a whole place (so a bad entry can't break the place sheet). */
export function parsePlaceMemory(raw: string | null): PlaceMemory {
  let v: unknown;
  try {
    v = JSON.parse(raw ?? '{}');
  } catch {
    return {};
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const whole = (p: unknown): p is OsmPlace & { seen: number } => isPlace(p) && Number.isFinite((p as { seen?: unknown }).seen);
  return Object.fromEntries(Object.entries(v).filter(([, p]) => whole(p))) as PlaceMemory;
}

/** The group's shared places (map_places_near), minus anything that isn't a whole place. */
export function parseSharedPlaces(data: unknown): OsmPlace[] {
  if (!Array.isArray(data)) return [];
  return data.filter(isPlace).map((p) => ({
    osm_type: p.osm_type,
    osm_id: p.osm_id,
    name: p.name.trim(),
    kind: p.kind,
    lat: p.lat,
    lng: p.lng,
    address: p.address ?? null,
  }));
}

/** Places from several lists, each place once (the first list's copy wins). */
export function mergePlaces(...lists: OsmPlace[][]): OsmPlace[] {
  const seen = new Set<string>();
  const out: OsmPlace[] = [];
  for (const list of lists) {
    for (const p of list) {
      const k = placeKey(p);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}

export function loadPlaceMemory(): PlaceMemory {
  try {
    return parsePlaceMemory(localStorage.getItem(PLACE_MEMORY));
  } catch {
    return {}; // no storage (private mode)
  }
}

export function savePlaceMemory(memory: PlaceMemory): void {
  try {
    localStorage.setItem(PLACE_MEMORY, JSON.stringify(memory));
  } catch {
    /* storage full or private mode: the sheet just has less to show offline */
  }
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

  const typed = typedPlaceMatches(osm, venues);
  for (const p of osm) {
    const linked = byOsm.get(osmKey(p));
    const saved = linked ?? typed.get(osmKey(p));
    add({
      key: saved ? `v:${saved.id}` : `o:${osmKey(p)}`,
      name: saved?.name ?? p.name,
      kind: saved?.kind ?? p.kind,
      lat: p.lat,
      lng: p.lng,
      address: saved?.address ?? p.address,
      venue: saved,
      osm: saved ? undefined : p,
      link: saved && !linked ? p : undefined,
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
