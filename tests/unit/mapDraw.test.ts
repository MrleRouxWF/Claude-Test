import { describe, expect, it } from 'vitest';
import type { MapArea, MapNight, MapPlace } from '../../src/lib/map';
import {
  areaInView,
  areaTop,
  dayName,
  hexBins,
  longestNight,
  metresPerPixel,
  nightsByArea,
  patchText,
  placeLabels,
  scaleBar,
  walksOf,
} from '../../src/lib/mapDraw';
import { venue } from './fixtures';

const place = (id: string, lat: number, lng: number, pints: number, byPerson: Record<string, number> = { j: pints }): MapPlace => ({
  venue: venue(id, id, { lat, lng }),
  lat,
  lng,
  pints,
  byPerson,
  top: null,
  newBeers: 0,
  visits: 1,
  first: '2027-01-02T20:00:00Z',
  last: '2027-01-02T20:00:00Z',
});
const area = (key: string, name: string, places: MapPlace[]): MapArea => ({
  key,
  name,
  places,
  pints: places.reduce((n, p) => n + p.pints, 0),
  lat: places[0].lat,
  lng: places[0].lng,
});
const night = (user: string, day: string, ...stops: string[]): MapNight => ({ user, day, stops });

// Sheffield (three pubs) and Leeds (two), about 50 km apart
const york = place('york', 53.3808, -1.4985, 6, { j: 4, s: 2 });
const fatCat = place('fatcat', 53.3891, -1.4728, 3, { j: 1, s: 2 });
const tap = place('tap', 53.3781, -1.4625, 1, { j: 0.5, s: 0.5 });
const crown = place('crown', 53.7998, -1.5491, 4);
const grove = place('grove', 53.7926, -1.5491, 2);
const sheffield = area('york', 'Sheffield', [york, fatCat, tap]);
const leeds = area('crown', 'Leeds', [crown, grove]);

describe('the map’s nights out', () => {
  it('keeps each area’s stops in order, a place twice in a row once, and drops nights at one place', () => {
    const nights = [
      night('j', '2027-01-02', 'york', 'fatcat', 'fatcat', 'tap'),
      // a day in Leeds, then home to Sheffield: two nights, one in each area
      night('s', '2027-01-03', 'crown', 'grove', 'york', 'fatcat'),
      // only one place in Leeds: not a night out there
      night('j', '2027-01-04', 'crown', 'york', 'tap'),
    ];
    const by = nightsByArea({ areas: [sheffield, leeds], nights });
    expect(by.get('york')).toEqual([
      night('j', '2027-01-02', 'york', 'fatcat', 'tap'),
      night('s', '2027-01-03', 'york', 'fatcat'),
      night('j', '2027-01-04', 'york', 'tap'),
    ]);
    expect(by.get('crown')).toEqual([night('s', '2027-01-03', 'crown', 'grove')]);
  });

  it('counts each step once a night, either way round, most walked first', () => {
    const walks = walksOf([
      night('j', '2027-01-02', 'york', 'fatcat', 'york', 'fatcat'),
      night('s', '2027-01-03', 'fatcat', 'york'),
      night('s', '2027-01-04', 'tap', 'york'),
    ]);
    expect(walks).toEqual([
      { a: 'fatcat', b: 'york', nights: 2 },
      { a: 'tap', b: 'york', nights: 1 },
    ]);
    expect(walksOf([])).toEqual([]);
  });

  it('finds the night at the most different places', () => {
    const long = night('s', '2027-01-03', 'york', 'fatcat', 'tap');
    expect(longestNight([night('j', '2027-01-02', 'york', 'fatcat', 'york', 'fatcat'), long])).toEqual({ night: long, places: 3 });
    expect(longestNight([])).toBeNull();
  });
});

describe('the map’s areas', () => {
  it('names who has had the most in an area, or no one when two tie', () => {
    expect(areaTop(sheffield)).toBe('j'); // 5.5 to 4.5
    expect(areaTop(area('x', 'X', [place('a', 0, 0, 2, { j: 1, s: 1 })]))).toBeNull();
    expect(areaTop(leeds)).toBe('j');
  });

  it('picks the area with the most pints in view, or none', () => {
    const north = (lat: number) => lat > 53.5;
    expect(areaInView([sheffield, leeds], (lat) => north(lat))?.name).toBe('Leeds');
    // both in view: Sheffield has more pints
    expect(areaInView([sheffield, leeds], () => true)?.name).toBe('Sheffield');
    // only the Sheffield Tap in view: still Sheffield, however few pints
    expect(areaInView([leeds, sheffield], (lat, lng) => lng > -1.47 && lat < 53.5)?.name).toBe('Sheffield');
    expect(areaInView([sheffield, leeds], () => false)).toBeNull();
  });
});

describe('heat hexagons', () => {
  it('adds up the pints of points in the same hexagon and keeps others apart', () => {
    const bins = hexBins(
      [
        { x: 1, y: 1, pints: 2, item: 'a' },
        { x: 4, y: -3, pints: 1.5, item: 'b' },
        { x: 100, y: 100, pints: 1, item: 'c' },
        { x: 3, y: 3, pints: 0, item: 'none' },
      ],
      20,
    );
    expect(bins).toHaveLength(2);
    const [first, far] = bins;
    expect(first.pints).toBeCloseTo(3.5, 9);
    expect(first.items).toEqual(['a', 'b']);
    expect([first.x, first.y]).toEqual([0, 0]);
    expect(far.items).toEqual(['c']);
    // the middle of a bin is within one size of each point in it
    expect(Math.hypot(far.x - 100, far.y - 100)).toBeLessThanOrEqual(20);
  });
});

describe('labels', () => {
  const frame: [number, number, number, number] = [0, 0, 300, 200];

  it('goes to the right of a star when there is room, else the left, above or below', () => {
    const [right] = placeLabels([{ id: 'a', x: 50, y: 50, r: 5, text: 'The York' }], [], frame);
    expect(right).toMatchObject({ id: 'a', anchor: 'start', x: 59 });
    // at the right edge: to the left
    const [left] = placeLabels([{ id: 'a', x: 290, y: 50, r: 5, text: 'The York' }], [], frame);
    expect(left).toMatchObject({ anchor: 'end', x: 281 });
  });

  it('never overlaps another label, another star or a blocked box, and skips a label with no room', () => {
    const stars = [
      { id: 'a', x: 50, y: 50, r: 5 },
      { id: 'b', x: 70, y: 52, r: 5 }, // just to the right of a
    ];
    const labels = placeLabels(
      [
        { id: 'a', x: 50, y: 50, r: 5, text: 'The York' },
        { id: 'b', x: 70, y: 52, r: 5, text: 'The Fat Cat' },
      ],
      stars,
      frame,
    );
    expect(labels.find((l) => l.id === 'a')?.anchor).not.toBe('start'); // b is in the way
    const boxes = labels.map((l) => l.id);
    expect(new Set(boxes).size).toBe(boxes.length);
    // the whole frame blocked: no labels at all
    expect(placeLabels([{ id: 'a', x: 50, y: 50, r: 5, text: 'The York' }], [], frame, [[0, 0, 300, 200]])).toEqual([]);
  });
});

describe('scale', () => {
  it('knows how far a pixel is on the map', () => {
    // at the equator, zoom 0: the world's 40,075 km over 256 pixels
    expect(metresPerPixel(0, 0)).toBeCloseTo(156_543.03, 1);
    // Sheffield at zoom 15: about 2.8 m
    expect(metresPerPixel(53.38, 15)).toBeCloseTo(2.85, 2);
  });

  it('gives a round distance a quarter of the way across, and how big a heat patch is', () => {
    expect(scaleBar(2.85, 360)).toEqual({ px: 200 / 2.85, label: '200 m' });
    expect(scaleBar(1000, 360).label).toBe('100 km'); // 360 × 0.28 × 1 km is just over 100 km
    expect(patchText(20, 2.85)).toBe('110 m');
    expect(patchText(20, 30)).toBe('1.2 km');
    expect(patchText(20, 2000)).toBe('80 km');
  });

  it('names a beer day', () => {
    expect(dayName('2026-12-05')).toBe('Sat 5 Dec');
  });
});
