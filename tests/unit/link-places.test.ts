// A place typed in by hand and the map's copy of it are one place: listed once,
// as the group's, and linked to the map when picked (migration 0004).
import { describe, expect, it, vi } from 'vitest';

// PlacePicker's imports reach the app's store, which reads the phone's storage as it loads
vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
    key: (i: number) => [...data.keys()][i] ?? null,
    get length() {
      return data.size;
    },
  };
});

import { candidateChoice, choiceIsHere, sameChoice, sameLink, venueRef, withLink, type PlaceChoice } from '../../src/components/PlacePicker';
import { placeCandidates, placeNameKey, rankCandidates, SAME_PLACE_M, typedPlaceMatches, type OsmPlace, type Position } from '../../src/lib/venues';
import { log, venue } from './fixtures';

// a spot in Sheffield; `north(m)` is m metres due north of it
const HERE = { lat: 53.3811, lng: -1.4893 };
const north = (m: number) => HERE.lat + m / 111_195;
const at = (accuracy: number): Position => ({ ...HERE, accuracy });
const NOW = Date.parse('2027-01-08T21:00:00Z');

let nextId = 1;
function osm(name: string, metres: number, over: Partial<OsmPlace> = {}): OsmPlace {
  return { osm_type: 'node', osm_id: nextId++, name, kind: 'pub', lat: north(metres), lng: HERE.lng, address: null, ...over };
}
const V1 = '11111111-1111-4111-8111-111111111111';
const V2 = '22222222-2222-4222-8222-222222222222';
const V3 = '33333333-3333-4333-8333-333333333333';
const pinned = (id: string, name: string, metres: number, over = {}) => venue(id, name, { lat: north(metres), lng: HERE.lng, ...over });

describe('place names', () => {
  it('ignore case, accents, punctuation, “&” and “The”', () => {
    const same = (a: string, b: string) => expect(placeNameKey(a)).toBe(placeNameKey(b));
    same('The Grindstone', 'grindstone');
    same('Fat Cat, The', 'The Fat Cat');
    same('Shakespeare’s', "SHAKESPEARES");
    same('Bath Hotel & Bar', 'The Bath Hotel and Bar');
    same('Café Néro', 'Cafe Nero');
    expect(placeNameKey('The York')).not.toBe(placeNameKey('York Tap'));
    expect(placeNameKey('Theatre Bar')).toBe('theatre bar');
  });
});

describe('matching places typed in by hand to the map', () => {
  it('matches a pinned place to the map place with its name close by', () => {
    const grindstone = pinned(V1, 'The Grindstone', 60);
    const map = osm('Grindstone', 0);
    expect([...typedPlaceMatches([map, osm('The Crown', 30)], [grindstone])]).toEqual([[`node/${map.osm_id}`, grindstone]]);
  });

  it('not when the map place is further than SAME_PLACE_M from the pin', () => {
    const far = typedPlaceMatches([osm('The Grindstone', SAME_PLACE_M + 70)], [pinned(V1, 'The Grindstone', 0)]);
    expect(far.size).toBe(0);
  });

  it('not a venue already linked to the map, nor Home', () => {
    const map = osm('The Crown', 0);
    const linked = venue(V1, 'The Crown', { osm_type: 'node', osm_id: 999, lat: HERE.lat, lng: HERE.lng });
    const home = venue(V2, 'Home', { kind: 'home' });
    expect(typedPlaceMatches([map, osm('Home', 0)], [linked, home]).size).toBe(0);
  });

  it('pairs the closest first, one to one', () => {
    const a = pinned(V1, 'The Crown', 0);
    const b = pinned(V2, 'The Crown', 100);
    const near = osm('The Crown', 90);
    const m = typedPlaceMatches([near], [a, b]);
    expect(m.get(`node/${near.osm_id}`)?.id).toBe(V2);
    expect(m.size).toBe(1);
  });

  it('matches a place with no pin by name only when it can’t be anywhere else', () => {
    const cobden = venue(V1, 'Cobden View');
    const map = osm('The Cobden View', 300);
    expect(typedPlaceMatches([map], [cobden]).get(`node/${map.osm_id}`)?.id).toBe(V1);
    expect(typedPlaceMatches([map, map], [cobden]).size).toBe(1); // the same place listed twice is one place

    // two map places called that: which one?
    expect(typedPlaceMatches([map, osm('Cobden View', 900)], [cobden]).size).toBe(0);
    // another group place called that (linked or not): which one was meant?
    expect(typedPlaceMatches([map], [cobden, venue(V2, 'Cobden View', { osm_type: 'way', osm_id: 5 })]).size).toBe(0);
    expect(typedPlaceMatches([map], [cobden, pinned(V3, 'Cobden View', 5000)]).size).toBe(0);
  });
});

describe('listing them', () => {
  const grindstone = pinned(V1, 'The Grindstone', 40, { created_by: 'u-jamie' });
  const logs = [log('u-me', 'b1', '2027-01-07T20:00:00Z', { venue_id: V1 }), log('u-sam', 'b2', '2027-01-07T20:30:00Z', { venue_id: V1 })];

  it('lists the group’s place once, at the map’s position, ready to link', () => {
    const map = osm('Grindstone', 0, { address: '3 Crookes, Sheffield' });
    const r = rankCandidates({ position: at(20), osm: [map], venues: [grindstone], logs, userId: 'u-me', now: NOW });
    expect(r.candidates).toHaveLength(1);
    expect(r.candidates[0]).toMatchObject({ key: `v:${V1}`, name: 'The Grindstone', venue: grindstone, link: map, usedCount: 2, address: '3 Crookes, Sheffield' });
    expect(r.candidates[0].distance).toBeLessThan(1);
    expect(r.selected?.key).toBe(`v:${V1}`);
  });

  it('a place already on the map carries no link', () => {
    const map = osm('The Crown', 0);
    const crown = venue(V2, 'The Crown', { osm_type: 'node', osm_id: map.osm_id, lat: map.lat, lng: map.lng });
    const r = rankCandidates({ position: at(20), osm: [map], venues: [crown], logs: [], userId: 'u-me', now: NOW });
    expect(r.candidates[0].link).toBeUndefined();
  });

  it('in search results too (by name or by postcode)', () => {
    const map = osm('Cobden View', 0, { address: 'Cobden View Road, Sheffield' });
    const [c] = placeCandidates([map], [venue(V2, 'Cobden View')], null);
    expect(c).toMatchObject({ key: `v:${V2}`, link: map, address: 'Cobden View Road, Sheffield' });
  });
});

describe('picking and saving them', () => {
  const typed = pinned(V1, 'The Grindstone', 40, { kind: 'other' });
  const map = osm('Grindstone', 0, { kind: 'pub', address: '3 Crookes, Sheffield' });
  const linkedChoice: PlaceChoice = { kind: 'venue', venue: typed, link: map };

  it('sends the venue’s id with the map place, so the server links them', () => {
    expect(venueRef(linkedChoice, null)).toEqual({
      id: V1,
      osm_type: 'node',
      osm_id: map.osm_id,
      name: 'The Grindstone',
      kind: 'pub', // it was “other”: the map knows better
      lat: map.lat,
      lng: map.lng,
      address: '3 Crookes, Sheffield',
    });
    // without a link, as before
    expect(venueRef({ kind: 'venue', venue: typed }, null)).toEqual({
      id: V1,
      name: 'The Grindstone',
      kind: 'other',
      lat: typed.lat,
      lng: typed.lng,
      address: null,
    });
  });

  it('keeps the group’s own kind and address', () => {
    const bar = pinned(V2, 'Bar One', 0, { kind: 'bar', address: 'Our note' });
    expect(venueRef({ kind: 'venue', venue: bar, link: osm('Bar One', 0) }, null)).toMatchObject({ kind: 'bar', address: 'Our note' });
  });

  it('a candidate becomes that choice, and the link counts for auto-picking but not for “same place”', () => {
    const c = rankCandidates({ position: at(20), osm: [map], venues: [typed], logs: [], userId: 'u-me', now: NOW }).candidates[0];
    expect(candidateChoice(c)).toEqual(linkedChoice);
    expect(sameChoice(linkedChoice, { kind: 'venue', venue: typed })).toBe(true);
    expect(sameLink(linkedChoice, { kind: 'venue', venue: typed })).toBe(false);
    expect(sameLink(linkedChoice, candidateChoice(c))).toBe(true);
  });

  it('picks up the link however the place was picked', () => {
    const c = rankCandidates({ position: at(20), osm: [map], venues: [typed], logs: [], userId: 'u-me', now: NOW }).candidates;
    expect(withLink({ kind: 'venue', venue: typed }, c)).toEqual(linkedChoice);
    expect(withLink({ kind: 'venue', venue: typed }, [])).toEqual({ kind: 'venue', venue: typed });
    expect(withLink({ kind: 'none' }, c)).toEqual({ kind: 'none' });
  });

  it('the map’s position says whether the phone is there, even for a place with no pin', () => {
    const unpinned: PlaceChoice = { kind: 'venue', venue: venue(V3, 'Cobden View'), link: osm('Cobden View', 30) };
    const drunk = new Date(NOW - 10 * 60_000).toISOString();
    expect(choiceIsHere(unpinned, at(20), drunk, NOW)).toBe(true);
    expect(choiceIsHere({ kind: 'venue', venue: venue(V3, 'Cobden View') }, at(20), drunk, NOW)).toBe(false);
  });
});
