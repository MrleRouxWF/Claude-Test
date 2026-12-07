import { describe, expect, it } from 'vitest';
import { distanceText, osmKind, parseOverpass, rankCandidates, type OsmPlace, type Position } from '../../src/lib/venues';
import { log, venue } from './fixtures';

// Places due north of here, `m` metres away.
const HERE = { lat: 53.7997, lng: -1.5492 };
const M_PER_DEG = 111_195;
const north = (m: number) => HERE.lat + m / M_PER_DEG;
const at = (accuracy: number): Position => ({ ...HERE, accuracy });

let nextId = 1;
function osm(name: string, metres: number, kind: OsmPlace['kind'] = 'pub'): OsmPlace {
  return { osm_type: 'node', osm_id: nextId++, name, kind, lat: north(metres), lng: HERE.lng, address: null };
}

const me = 'u-me';
const rank = (over: Partial<Parameters<typeof rankCandidates>[0]>) =>
  rankCandidates({ position: at(20), osm: [], venues: [], logs: [], userId: me, now: Date.parse('2027-01-08T21:00:00Z'), ...over });

describe('working out which pub you are in', () => {
  it('picks the nearest pub when it is clearly the closest', () => {
    const r = rank({ osm: [osm('The Crown', 15), osm('North Bar', 120, 'bar')] });
    expect(r.selected?.name).toBe('The Crown');
    expect(r.candidates.map((c) => c.name)).toEqual(['The Crown', 'North Bar']);
  });

  it('asks instead of guessing when two pubs are about as close', () => {
    const r = rank({ osm: [osm('The Crown', 20), osm('The Angel', 30)] });
    expect(r.selected).toBeNull();
    expect(r.candidates[0].name).toBe('The Crown');
  });

  it('needs a bigger gap when the location is vaguer', () => {
    expect(rank({ position: at(10), osm: [osm('A', 20), osm('B', 50)] }).selected?.name).toBe('A');
    expect(rank({ position: at(80), osm: [osm('A', 20), osm('B', 50)] }).selected).toBeNull();
  });

  it('prefers a pub to a shop that is a bit nearer', () => {
    const r = rank({ osm: [osm('Bottle Shop', 10, 'shop'), osm('The Crown', 40)] });
    expect(r.selected?.name).toBe('The Crown');
  });

  it('asks when a restaurant is much nearer than the pub', () => {
    const r = rank({ osm: [osm('Pizza Place', 15, 'restaurant'), osm('The Crown', 40)] });
    expect(r.selected).toBeNull();
    expect(r.candidates.map((c) => c.name)).toEqual(['The Crown', 'Pizza Place']);
  });

  it('does not pick anything too far away', () => {
    expect(rank({ osm: [osm('The Crown', 400)] }).selected).toBeNull();
  });

  it('keeps you in the same pub as your last log', () => {
    const local = venue('v-local', 'The Local', { lat: north(120), lng: HERE.lng });
    const r = rank({
      osm: [osm('The Crown', 40)],
      venues: [local],
      logs: [log(me, 'b-1', '2027-01-08T20:00:00Z', { venue_id: local.id })],
    });
    expect(r.selected?.name).toBe('The Local');
  });

  it('uses the group’s saved name for a place it already knows', () => {
    const p = osm('Crown Inn', 15);
    const saved = venue('v-crown', 'The Crown (Briggate)', { osm_type: 'node', osm_id: p.osm_id, lat: p.lat, lng: p.lng });
    const r = rank({ osm: [p], venues: [saved] });
    expect(r.selected).toMatchObject({ key: 'v:v-crown', name: 'The Crown (Briggate)' });
  });

  it('without a location, picks only where you already are', () => {
    expect(rank({ position: null, osm: [osm('The Crown', 15)] }).selected).toBeNull();
  });
});

describe('reading OpenStreetMap results', () => {
  it('keeps named places, with a centre for buildings', () => {
    const places = parseOverpass({
      elements: [
        { type: 'node', id: 1, lat: 53.8, lon: -1.5, tags: { amenity: 'pub', name: 'The Crown', 'addr:street': 'Briggate', 'addr:city': 'Leeds' } },
        { type: 'way', id: 2, center: { lat: 53.8, lon: -1.5 }, tags: { shop: 'alcohol', name: ' Bottle Shop ' } },
        { type: 'node', id: 3, lat: 53.8, lon: -1.5, tags: { amenity: 'pub' } },
      ],
    });
    expect(places).toEqual([
      { osm_type: 'node', osm_id: 1, name: 'The Crown', kind: 'pub', lat: 53.8, lng: -1.5, address: 'Briggate, Leeds' },
      { osm_type: 'way', osm_id: 2, name: 'Bottle Shop', kind: 'shop', lat: 53.8, lng: -1.5, address: null },
    ]);
  });
  it('sorts places into kinds', () => {
    expect(osmKind({ amenity: 'biergarten' })).toBe('bar');
    expect(osmKind({ craft: 'brewery' })).toBe('brewery');
    expect(osmKind({ amenity: 'social_club' })).toBe('club');
    expect(osmKind({ tourism: 'hotel' })).toBe('hotel');
  });
  it('rounds distances for display', () => {
    expect(distanceText(17)).toBe('15 m');
    expect(distanceText(1530)).toBe('1.5 km');
    expect(distanceText(Infinity)).toBe('');
  });
});
