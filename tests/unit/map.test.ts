import { describe, expect, it } from 'vitest';
import { AREA_KM, bearingDeg, compassPoint, distanceKm, mapData, townOf } from '../../src/lib/map';
import { computeStats, type StatsInput } from '../../src/lib/stats';
import { beer, byId, log, profile, settings, venue } from './fixtures';

const J = 'u-jamie';
const S = 'u-sam';
const people = [profile(J, 'Jamie', 1), profile(S, 'Sam', 2)];
const punk = beer('b-punk', 'Punk IPA', 'BrewDog');
const table = beer('b-table', 'Table Beer', 'The Kernel', { abv: 3 });
const stout = beer('b-stout', 'London Black', 'The Kernel', { style: 'Stout' });

// two pubs in Sheffield, one in Leeds (about 50 km away), Home and a typed-in place with no pin
const york = venue('v-york', 'The York', { lat: 53.3808, lng: -1.4985, address: '243 Fulwood Road, Sheffield' });
const fatCat = venue('v-fatcat', 'The Fat Cat', { lat: 53.3891, lng: -1.4728, address: '23 Alma Street, Sheffield' });
const crown = venue('v-crown', 'The Crown', { lat: 53.7998, lng: -1.5491, address: 'Briggate' });
const home = venue('v-home', 'Home', { kind: 'home' });
const typed = venue('v-typed', 'Somewhere', { kind: 'other' });
const venues = byId([york, fatCat, crown, home, typed]);

function stats(logs: StatsInput['logs']) {
  return computeStats({
    settings: settings(),
    profiles: people,
    beers: byId([punk, table, stout]),
    venues,
    logs,
    season: 'challenge',
    now: new Date('2027-01-11T12:00:00Z'),
  });
}

const at = (v: string, over = {}) => ({ venue_id: v, ...over });
const logs = [
  log(J, punk.id, '2027-01-02T20:00:00Z', at(york.id)),
  log(J, table.id, '2027-01-02T21:00:00Z', at(york.id, { volume_ml: 284 })),
  log(S, stout.id, '2027-01-03T20:00:00Z', at(york.id)),
  log(S, punk.id, '2027-01-04T20:00:00Z', at(fatCat.id)),
  log(J, stout.id, '2027-01-05T20:00:00Z', at(crown.id)),
  log(J, punk.id, '2027-01-06T20:00:00Z', at(home.id)),
  log(S, table.id, '2027-01-06T20:00:00Z', at(typed.id, { volume_ml: 189 })),
  log(S, punk.id, '2027-01-07T20:00:00Z'),
];

describe('the map’s places', () => {
  it('draws only places with a position, and says how much it leaves out', () => {
    const d = mapData(stats(logs), venues);
    expect(d.places.map((p) => p.venue.name)).toEqual(['The York', 'The Crown', 'The Fat Cat']); // a pint each: by name
    expect(d.total).toBeCloseTo(6.5 + 189 / 568, 5);
    expect(d.mapped).toBeCloseTo(1 + 0.5 + 1 + 1 + 1, 5);
    expect(d.home).toBeCloseTo(1, 5);
    expect(d.unplaced).toBeCloseTo(189 / 568 + 1, 5);
    expect(d.mapped + d.home + d.unplaced).toBeCloseTo(d.total, 9);
  });

  it('adds up each place: pints per person, new beers, visits, first and last', () => {
    const york_ = mapData(stats(logs), venues).places[0];
    expect(york_.pints).toBeCloseTo(2.5, 5);
    expect(york_.byPerson[J]).toBeCloseTo(1.5, 5);
    expect(york_.byPerson[S]).toBeCloseTo(1, 5);
    expect(york_.top).toBe(J);
    expect(york_.newBeers).toBe(3); // Punk, Table Beer and the stout were all first had there
    expect(york_.visits).toBe(2);
    expect(york_.first).toBe('2027-01-02T20:00:00Z');
    expect(york_.last).toBe('2027-01-03T20:00:00Z');
  });

  it('names no regular when two have had the same', () => {
    const d = mapData(stats([log(J, punk.id, '2027-01-02T20:00:00Z', at(york.id)), log(S, table.id, '2027-01-02T20:00:00Z', at(york.id))]), venues);
    expect(d.places[0].top).toBeNull();
  });

  it('shows one person’s drinking on its own', () => {
    const d = mapData(stats(logs), venues, S);
    // a tie on pints: more beers new to the group first
    expect(d.places.map((p) => [p.venue.name, p.pints, p.newBeers])).toEqual([
      ['The York', 1, 1], // Sam found the stout there; Jamie found the other two
      ['The Fat Cat', 1, 0],
    ]);
    expect(d.home).toBe(0);
    expect(d.unplaced).toBeCloseTo(189 / 568 + 1, 5);
  });
});

describe('areas', () => {
  it('keeps a city together and puts a trip away in an area of its own, named after its town', () => {
    const areas = mapData(stats(logs), venues).areas;
    expect(areas.map((a) => [a.name, a.places.length])).toEqual([
      ['Sheffield', 2],
      ['Around The Crown', 1], // its address has no town
    ]);
    const sheff = areas[0];
    expect(sheff.lat).toBeGreaterThan(york.lat!);
    expect(sheff.lat).toBeLessThan(fatCat.lat!);
  });

  it('chains places a crawl apart into one area', () => {
    // three pubs 15 km apart in a line: each is near the next, the ends are 30 km apart
    const a = venue('v-a', 'A', { lat: 53.0, lng: -1.5 });
    const b = venue('v-b', 'B', { lat: 53.0 + 15 / 111.2, lng: -1.5 });
    const c = venue('v-c', 'C', { lat: 53.0 + 30 / 111.2, lng: -1.5 });
    expect(distanceKm(a.lat!, a.lng!, c.lat!, c.lng!)).toBeGreaterThan(AREA_KM);
    const vs = byId([a, b, c]);
    const st = computeStats({
      settings: settings(),
      profiles: people,
      beers: byId([punk]),
      venues: vs,
      logs: [a, b, c].map((v, i) => log(J, punk.id, `2027-01-0${i + 2}T20:00:00Z`, at(v.id))),
      season: 'challenge',
      now: new Date('2027-01-11T12:00:00Z'),
    });
    expect(mapData(st, vs).areas).toHaveLength(1);
  });

  it('measures distance on the earth, and reads the town off an address', () => {
    expect(distanceKm(53.3808, -1.4985, 53.7998, -1.5491)).toBeCloseTo(46.7, 0);
    expect(townOf('243 Fulwood Road, Sheffield')).toBe('Sheffield');
    expect(townOf('Briggate')).toBeNull();
    expect(townOf(null)).toBeNull();
  });
});

describe('direction', () => {
  it('measures the bearing clockwise from north', () => {
    expect(bearingDeg(53.38, -1.5, 53.8, -1.5)).toBeCloseTo(0, 5); // due north
    expect(bearingDeg(53.38, -1.5, 53.38, -1.4)).toBeCloseTo(90, 0); // east (a great circle bends a little)
    expect(bearingDeg(53.38, -1.5, 53.0, -1.5)).toBeCloseTo(180, 5);
    expect(bearingDeg(53.38, -1.5, 53.38, -1.6)).toBeCloseTo(270, 0);
    // from The York to Delirium Café in Brussels: south-east
    const b = bearingDeg(53.3808, -1.4985, 50.8486, 4.3537);
    expect(b).toBeGreaterThan(120);
    expect(b).toBeLessThan(135);
  });

  it('names the nearest compass point', () => {
    expect([0, 22, 23, 90, 134, 136, 180, 225, 270, 314, 316, 337, 338, 359, -45, 405].map(compassPoint)).toEqual([
      'N', 'N', 'NE', 'E', 'SE', 'SE', 'S', 'SW', 'W', 'NW', 'NW', 'NW', 'N', 'N', 'NW', 'NE',
    ]);
  });
});
