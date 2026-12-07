// Working out which pub you're in. Phone GPS indoors is often 20–100 m out
// and town centres have several pubs inside that, so this never silently
// guesses: it ranks candidates and pre-selects the best one for a one-tap fix.
import type { Log, Venue, VenueKind } from './types';

export const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];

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

export function overpassQuery(lat: number, lng: number, radius: number): string {
  const a = `(around:${Math.round(radius)},${lat.toFixed(6)},${lng.toFixed(6)})`;
  return `[out:json][timeout:10];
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

export function parseOverpass(json: { elements?: OverpassElement[] }): OsmPlace[] {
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

export async function fetchOsmPlaces(pos: Position, signal?: AbortSignal): Promise<OsmPlace[]> {
  const radius = Math.min(Math.max(250, pos.accuracy + 100), 800);
  const body = new URLSearchParams({ data: overpassQuery(pos.lat, pos.lng, radius) });
  let lastError: unknown;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      signal?.addEventListener('abort', () => ctrl.abort());
      const res = await fetch(url, { method: 'POST', body, signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      return parseOverpass(await res.json());
    } catch (e) {
      if (signal?.aborted) throw e;
      lastError = e;
    }
  }
  throw lastError ?? new Error('No map server answered');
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
