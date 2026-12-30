// The map screen's numbers: the group's places that have a position, and the
// pints’ worth drunk at each, from the same in-season logs as the stats. Home
// never has a position (a home's location is never saved), so it is never
// drawn; what was drunk there, or with no place, is counted so the screen can
// say how much of the drinking the map shows.
import type { Stats } from './stats';
import type { Venue } from './types';

export interface MapPlace {
  venue: Venue;
  lat: number;
  lng: number;
  pints: number;
  byPerson: Record<string, number>; // pints’ worth per member
  top: string | null; // the member with the most pints here; null when two tie
  newBeers: number; // beers new to the group that were first had here
  visits: number; // beer days with a log here
  first: string; // drunk_at of the first log here
  last: string; // and of the latest
}

export interface MapArea {
  key: string;
  name: string; // the town most of its pints were drunk in, or “Around <place>”
  places: MapPlace[]; // most pints first
  pints: number;
  lat: number; // the pints-weighted middle
  lng: number;
}

/** One person's beer day at two or more places on the map. */
export interface MapNight {
  user: string;
  day: string; // the beer day (04:00–04:00)
  stops: string[]; // venue ids in the order drunk at; a place twice in a row counts once
}

/** The pints drunk at one place on one beer day: the replay steps through these. */
export interface MapStep {
  day: string;
  venue: string;
  pints: number;
}

export interface MapData {
  places: MapPlace[]; // most pints first
  areas: MapArea[]; // most pints first
  total: number; // pints’ worth of every log in view
  mapped: number; // …at a place on the map
  home: number; // …at Home
  unplaced: number; // …with no place, or at one with no position
  nights: MapNight[]; // oldest first
  steps: MapStep[]; // oldest first
}

/** Places this close (km), chained, are one area: a crawl stays together, a trip away is its own. */
export const AREA_KM = 25;

const EARTH_KM = 6371.0088;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The town at the end of an OpenStreetMap address (“12 Fulwood Road, Sheffield”), if it has one. */
export function townOf(address: string | null): string | null {
  if (!address) return null;
  const i = address.lastIndexOf(', ');
  return i < 0 ? null : address.slice(i + 2).trim() || null;
}

export function mapData(stats: Stats, venues: Record<string, Venue>, who: string | null = null): MapData {
  const rows = new Map<string, MapPlace>();
  const days = new Map<string, Set<string>>();
  let total = 0;
  let home = 0;
  let unplaced = 0;
  const onMap: Array<{ user: string; day: string; at: number; venue: string; pints: number }> = [];
  for (const e of stats.enriched) {
    if (who && e.log.user_id !== who) continue;
    total += e.pints;
    const v = e.log.venue_id ? venues[e.log.venue_id] : undefined;
    if (v?.kind === 'home') {
      home += e.pints;
      continue;
    }
    if (!v || v.lat == null || v.lng == null) {
      unplaced += e.pints;
      continue;
    }
    let row = rows.get(v.id);
    if (!row) {
      row = { venue: v, lat: v.lat, lng: v.lng, pints: 0, byPerson: {}, top: null, newBeers: 0, visits: 0, first: e.log.drunk_at, last: e.log.drunk_at };
      rows.set(v.id, row);
      days.set(v.id, new Set());
    }
    row.pints += e.pints;
    row.byPerson[e.log.user_id] = (row.byPerson[e.log.user_id] ?? 0) + e.pints;
    if (e.log.drunk_at < row.first) row.first = e.log.drunk_at;
    if (e.log.drunk_at > row.last) row.last = e.log.drunk_at;
    days.get(v.id)!.add(e.dayKey);
    onMap.push({ user: e.log.user_id, day: e.dayKey, at: Date.parse(e.log.drunk_at), venue: v.id, pints: e.pints });
  }
  for (const e of stats.firstFind.values()) {
    if (who && e.log.user_id !== who) continue;
    const row = e.log.venue_id ? rows.get(e.log.venue_id) : undefined;
    if (row) row.newBeers += 1;
  }
  for (const row of rows.values()) {
    row.visits = days.get(row.venue.id)!.size;
    const ranked = Object.entries(row.byPerson).sort((a, b) => b[1] - a[1]);
    row.top = ranked.length === 1 || ranked[0][1] - ranked[1][1] > 1e-9 ? ranked[0][0] : null;
  }
  const places = [...rows.values()].sort((a, b) => b.pints - a.pints || b.newBeers - a.newBeers || a.venue.name.localeCompare(b.venue.name));
  const mapped = places.reduce((sum, p) => sum + p.pints, 0);
  return { places, areas: groupAreas(places), total, mapped, home, unplaced, ...nightsAndSteps(onMap) };
}

function nightsAndSteps(onMap: Array<{ user: string; day: string; at: number; venue: string; pints: number }>) {
  onMap.sort((a, b) => a.at - b.at);
  const steps = new Map<string, MapStep>();
  const nights = new Map<string, MapNight>();
  for (const x of onMap) {
    const step = steps.get(`${x.day}|${x.venue}`);
    if (step) step.pints += x.pints;
    else steps.set(`${x.day}|${x.venue}`, { day: x.day, venue: x.venue, pints: x.pints });
    const night = nights.get(`${x.user}|${x.day}`);
    if (!night) nights.set(`${x.user}|${x.day}`, { user: x.user, day: x.day, stops: [x.venue] });
    else if (night.stops[night.stops.length - 1] !== x.venue) night.stops.push(x.venue);
  }
  return {
    nights: [...nights.values()].filter((n) => n.stops.length > 1).sort((a, b) => a.day.localeCompare(b.day) || a.user.localeCompare(b.user)),
    steps: [...steps.values()].sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/** Single-link groups: a place joins an area when it is within AREA_KM of any place already in it. */
function groupAreas(places: MapPlace[]): MapArea[] {
  const parent = places.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < places.length; i++) {
    for (let j = i + 1; j < places.length; j++) {
      if (distanceKm(places[i].lat, places[i].lng, places[j].lat, places[j].lng) <= AREA_KM) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, MapPlace[]>();
  places.forEach((p, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(p);
    else groups.set(root, [p]);
  });
  return [...groups.values()]
    .map((ps) => {
      const pints = ps.reduce((sum, p) => sum + p.pints, 0);
      return {
        key: ps[0].venue.id,
        name: areaName(ps),
        places: ps,
        pints,
        lat: ps.reduce((sum, p) => sum + p.lat * p.pints, 0) / pints,
        lng: ps.reduce((sum, p) => sum + p.lng * p.pints, 0) / pints,
      };
    })
    .sort((a, b) => b.pints - a.pints);
}

function areaName(ps: MapPlace[]): string {
  const towns = new Map<string, number>();
  for (const p of ps) {
    const t = townOf(p.venue.address);
    if (t) towns.set(t, (towns.get(t) ?? 0) + p.pints);
  }
  const best = [...towns.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : `Around ${ps[0].venue.name}`;
}
