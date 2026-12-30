// How the map screen draws the places, kept apart from Leaflet so it can be
// tested: which area is in view, each area's nights out and the steps walked
// between its places, heat hexagons, direct labels that never overlap, and a
// scale bar. Positions are screen pixels; Leaflet turns places into them.
import { int } from './format';
import type { MapArea, MapData, MapNight } from './map';

/** Zoomed out further than this, a town's places would sit on top of each other: each area is one star. */
export const AREA_ZOOM = 11;

/** Metres per screen pixel on OpenStreetMap's tiles (Web Mercator) at a latitude and zoom. */
export function metresPerPixel(lat: number, zoom: number): number {
  return (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** zoom);
}

const NICE_M = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000, 2_000_000];

/** A round distance about a quarter of the width across, and how many pixels it is. */
export function scaleBar(mpp: number, width: number): { px: number; label: string } {
  const target = width * 0.28 * mpp;
  const m = [...NICE_M].reverse().find((x) => x <= target) ?? NICE_M[0];
  return { px: m / mpp, label: m >= 1000 ? `${int(m / 1000)} km` : `${int(m)} m` };
}

/** Roughly how far across a heat hexagon is (it is twice its size tall): “300 m”, “1.2 km”, “40 km”. */
export function patchText(sizePx: number, mpp: number): string {
  const m = 2 * sizePx * mpp;
  if (m >= 10_000) return `${int(m / 1000)} km`;
  return m >= 1000 ? `${Math.round(m / 100) / 10} km` : `${Math.round(m / 10) * 10} m`;
}

/**
 * Each area's nights out: a night's stops in that area, in order, a place twice
 * in a row once. A day trip's evening counts there without the lunch back home.
 */
export function nightsByArea(data: Pick<MapData, 'areas' | 'nights'>): Map<string, MapNight[]> {
  const areaOf = new Map<string, string>();
  for (const a of data.areas) for (const p of a.places) areaOf.set(p.venue.id, a.key);
  const out = new Map<string, MapNight[]>(data.areas.map((a) => [a.key, []]));
  for (const n of data.nights) {
    for (const key of new Set(n.stops.map((id) => areaOf.get(id)))) {
      if (!key) continue;
      const stops = n.stops.filter((id) => areaOf.get(id) === key).filter((id, i, here) => i === 0 || here[i - 1] !== id);
      if (stops.length > 1) out.get(key)!.push({ ...n, stops });
    }
  }
  return out;
}

export interface Walk {
  a: string;
  b: string;
  nights: number;
}

/** The steps between two places, either way round, counted once per night: most walked first. */
export function walksOf(nights: MapNight[]): Walk[] {
  const all = new Map<string, Walk>();
  for (const n of nights) {
    const seen = new Set<string>();
    for (let i = 1; i < n.stops.length; i++) {
      const [a, b] = [n.stops[i - 1], n.stops[i]].sort();
      const key = `${a}|${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const w = all.get(key);
      if (w) w.nights += 1;
      else all.set(key, { a, b, nights: 1 });
    }
  }
  return [...all.values()].sort((x, y) => y.nights - x.nights || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

/** The night out at the most different places (then the most stops); null when there are none. */
export function longestNight(nights: MapNight[]): { night: MapNight; places: number } | null {
  let best: { night: MapNight; places: number } | null = null;
  for (const n of nights) {
    const places = new Set(n.stops).size;
    if (!best || places > best.places || (places === best.places && n.stops.length > best.night.stops.length)) best = { night: n, places };
  }
  return best;
}

/** Who has had the most pints across an area's places; null when two tie. */
export function areaTop(a: MapArea): string | null {
  const by: Record<string, number> = {};
  for (const p of a.places) for (const [id, n] of Object.entries(p.byPerson)) by[id] = (by[id] ?? 0) + n;
  const ranked = Object.entries(by).sort((x, y) => y[1] - x[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] - ranked[1][1] > 1e-9) ? ranked[0][0] : null;
}

/** The area with the most pints at its places in view; null when none of them is. */
export function areaInView(areas: MapArea[], inView: (lat: number, lng: number) => boolean): MapArea | null {
  let best: MapArea | null = null;
  let most = -1;
  for (const a of areas) {
    let here = -1;
    for (const p of a.places) if (inView(p.lat, p.lng)) here = Math.max(here, 0) + p.pints;
    if (here > most) [best, most] = [a, here];
  }
  return best;
}

export interface Hex<T> {
  key: string;
  x: number; // the middle
  y: number;
  pints: number;
  items: T[];
}

/**
 * Pointy-top hexagons of a size (px, middle to corner) laid over points: each
 * point's pints go to the one it falls in. The grid is fixed to the space the
 * points are in, so the bins don't change as the map moves, only as it zooms.
 */
export function hexBins<T>(points: Array<{ x: number; y: number; pints: number; item: T }>, size: number): Hex<T>[] {
  const bins = new Map<string, Hex<T>>();
  for (const pt of points) {
    if (!(pt.pints > 0)) continue;
    const [q, r] = hexRound(((Math.sqrt(3) / 3) * pt.x - pt.y / 3) / size, ((2 / 3) * pt.y) / size);
    const key = `${q},${r}`;
    const bin = bins.get(key);
    if (bin) {
      bin.pints += pt.pints;
      bin.items.push(pt.item);
    } else bins.set(key, { key, x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r, pints: pt.pints, items: [pt.item] });
  }
  return [...bins.values()];
}

function hexRound(qf: number, rf: number): [number, number] {
  const sf = -qf - rf;
  let [q, r] = [Math.round(qf), Math.round(rf)];
  const s = Math.round(sf);
  const [dq, dr, ds] = [Math.abs(q - qf), Math.abs(r - rf), Math.abs(s - sf)];
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q + 0, r + 0]; // never -0, so keys match
}

/** An SVG polygon's points for a pointy-top hexagon. */
export function hexPoints(x: number, y: number, size: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 30);
    return `${(x + size * Math.cos(a)).toFixed(1)},${(y + size * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
}

/** left, top, right, bottom */
export type Box = [number, number, number, number];

export interface Label {
  id: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  text: string;
}

const CHAR = 6.2; // px per character at the labels' 11px

/**
 * Direct labels for the stars asked for, in order: to the right, the left,
 * above, then below, skipping any that would overlap a label already placed,
 * another star or a blocked box (the zoom buttons), or leave the frame.
 */
export function placeLabels(
  asks: Array<{ id: string; x: number; y: number; r: number; text: string }>,
  stars: Array<{ id: string; x: number; y: number; r: number }>,
  frame: Box,
  blocked: Box[] = [],
): Label[] {
  const overlaps = (b: Box, o: Box) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1];
  const taken: Box[] = [...blocked];
  const dots = stars.map((s) => ({ id: s.id, box: [s.x - s.r, s.y - s.r, s.x + s.r, s.y + s.r] as Box }));
  const out: Label[] = [];
  for (const s of asks) {
    const { x, y, r } = s;
    const tw = s.text.length * CHAR;
    const spots: Array<{ anchor: Label['anchor']; x: number; y: number; box: Box }> = [
      { anchor: 'start', x: x + r + 4, y: y + 4, box: [x + r + 4, y - 8, x + r + 4 + tw, y + 5] },
      { anchor: 'end', x: x - r - 4, y: y + 4, box: [x - r - 4 - tw, y - 8, x - r - 4, y + 5] },
      { anchor: 'middle', x, y: y - r - 5, box: [x - tw / 2, y - r - 17, x + tw / 2, y - r - 4] },
      { anchor: 'middle', x, y: y + r + 13, box: [x - tw / 2, y + r + 2, x + tw / 2, y + r + 15] },
    ];
    for (const spot of spots) {
      const b = spot.box;
      if (b[0] < frame[0] || b[1] < frame[1] || b[2] > frame[2] || b[3] > frame[3]) continue;
      if (taken.some((o) => overlaps(b, o)) || dots.some((d) => d.id !== s.id && overlaps(b, d.box))) continue;
      taken.push(b);
      out.push({ id: s.id, x: spot.x, y: spot.y, anchor: spot.anchor, text: s.text });
      break;
    }
  }
  return out;
}

/** “Sat 5 Dec” for a beer day’s key. */
export function dayName(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
