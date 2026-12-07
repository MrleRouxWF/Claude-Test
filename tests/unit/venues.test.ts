import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  distanceText,
  fetchOsmPlaces,
  NoPlacesError,
  osmKind,
  overpassQuery,
  parseOverpass,
  parsePhoton,
  photonUrl,
  rankCandidates,
  type OsmPlace,
  type Position,
} from '../../src/lib/venues';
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

describe('reading Photon results', () => {
  it('gives the same places, with OpenStreetMap ids', () => {
    const places = parsePhoton({
      features: [
        {
          geometry: { coordinates: [-1.5, 53.8] },
          properties: { osm_type: 'W', osm_id: 2, osm_key: 'amenity', osm_value: 'pub', name: ' The Crown ', housenumber: '8', street: 'Briggate', city: 'Leeds' },
        },
        { geometry: { coordinates: [-1.5, 53.8] }, properties: { osm_type: 'N', osm_id: 3, osm_key: 'craft', osm_value: 'brewery', name: 'Tap Room' } },
        { geometry: { coordinates: [-1.5, 53.8] }, properties: { osm_type: 'N', osm_id: 4, osm_key: 'amenity', osm_value: 'bar' } },
      ],
    });
    expect(places).toEqual([
      { osm_type: 'way', osm_id: 2, name: 'The Crown', kind: 'pub', lat: 53.8, lng: -1.5, address: '8 Briggate, Leeds' },
      { osm_type: 'node', osm_id: 3, name: 'Tap Room', kind: 'brewery', lat: 53.8, lng: -1.5, address: null },
    ]);
  });
  it('treats nothing nearby as an answer', () => {
    expect(parsePhoton({ features: [] })).toEqual([]);
  });
  it('doesn’t trust an answer that ignored the filter', () => {
    const street = { geometry: { coordinates: [-1.5, 53.8] }, properties: { osm_type: 'W', osm_id: 5, osm_key: 'highway', osm_value: 'residential', name: 'Briggate' } };
    expect(() => parsePhoton({ features: [street] })).toThrow('unexpected answer');
    expect(() => parsePhoton({ message: 'Bad request' })).toThrow('unexpected answer');
  });
});

describe('asking the map services', () => {
  const here: Position = { lat: 53.799712, lng: -1.549234, accuracy: 20 };
  const crownEl = { type: 'node', id: 1001, lat: 53.79985, lon: -1.54915, tags: { amenity: 'pub', name: 'The Crown' } };
  const crown: OsmPlace = { osm_type: 'node', osm_id: 1001, name: 'The Crown', kind: 'pub', lat: 53.79985, lng: -1.54915, address: null };
  const photonCrown = {
    features: [{ geometry: { coordinates: [-1.54915, 53.79985] }, properties: { osm_type: 'N', osm_id: 1001, osm_key: 'amenity', osm_value: 'pub', name: 'The Crown' } }],
  };

  type Reply = Response | Error | 'hang';
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  /** Stands in for fetch: each host replies as told; returns the calls made. */
  function stubFetch(replies: Record<string, () => Reply>) {
    const calls: { host: string; url: string; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      const host = new URL(url).host;
      calls.push({ host, url, init });
      const r = replies[host]?.() ?? new TypeError('fetch failed');
      if (r === 'hang') {
        return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));
      }
      return r instanceof Error ? Promise.reject(r) : Promise.resolve(r);
    });
    return calls;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends a position rounded to about 10 m', () => {
    expect(overpassQuery(here.lat, here.lng, 250)).toContain('(around:250,53.7997,-1.5492)');
    const q = new URL(photonUrl('https://photon.komoot.io/reverse', here.lat, here.lng, 250)).searchParams;
    expect([q.get('lat'), q.get('lon'), q.get('radius')]).toEqual(['53.7997', '-1.5492', '0.25']);
    expect(q.getAll('osm_tag')).toContain('amenity:pub');
  });

  it('uses the main Overpass server when it answers', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({ 'overpass-api.de': () => json({ elements: [crownEl] }) });
    await expect(fetchOsmPlaces(here)).resolves.toEqual([crown]);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de']);
    expect(calls[0].init.method).toBe('POST');
  });

  it('asks the next service at once when one fails', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({ 'overpass-api.de': () => json({}, 502), 'photon.komoot.io': () => json(photonCrown) });
    await expect(fetchOsmPlaces(here)).resolves.toEqual([crown]);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io']);
  });

  it('asks the next service alongside a slow one, and takes the first answer', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({ 'overpass-api.de': () => 'hang', 'photon.komoot.io': () => json(photonCrown) });
    const result = fetchOsmPlaces(here);
    await vi.advanceTimersByTimeAsync(2999);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de']);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual([crown]);
    expect(calls[0].init.signal?.aborted).toBe(true); // the slow one is stopped
  });

  it('counts a query the server gave up on as a failure, not as nothing nearby', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({
      'overpass-api.de': () => json({ elements: [], remark: 'runtime error: Query timed out in "query" at line 3 after 11 seconds.' }),
      'photon.komoot.io': () => json(photonCrown),
    });
    await expect(fetchOsmPlaces(here)).resolves.toEqual([crown]);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io']);
  });

  it('when every service fails, says why for each', async () => {
    vi.useFakeTimers();
    stubFetch({
      'overpass-api.de': () => json({}, 502),
      'photon.komoot.io': () => new TypeError('Load failed'),
      'overpass.private.coffee': () => 'hang',
    });
    const result = fetchOsmPlaces(here);
    const check = expect(result).rejects.toEqual(
      new NoPlacesError(['overpass-api.de: error 502', 'photon.komoot.io: couldn’t connect', 'overpass.private.coffee: no answer in time']),
    );
    await vi.advanceTimersByTimeAsync(12_000);
    await check;
    await expect(result).rejects.toHaveProperty('reasons', [
      'overpass-api.de: error 502',
      'photon.komoot.io: couldn’t connect',
      'overpass.private.coffee: no answer in time',
    ]);
  });

  it('says a busy server is busy', async () => {
    vi.useFakeTimers();
    stubFetch({ 'overpass-api.de': () => json({}, 429), 'photon.komoot.io': () => new Response('<html>', { status: 200 }), 'overpass.private.coffee': () => json({}, 504) });
    await expect(fetchOsmPlaces(here)).rejects.toHaveProperty('reasons', [
      'overpass-api.de: busy (429)',
      'photon.komoot.io: unreadable answer',
      'overpass.private.coffee: error 504',
    ]);
  });

  it('stops asking when the log screen closes', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({ 'overpass-api.de': () => 'hang' });
    const ctrl = new AbortController();
    const result = fetchOsmPlaces(here, ctrl.signal);
    const check = expect(result).rejects.toThrow(/abort/i);
    ctrl.abort();
    await check;
    expect(calls[0].init.signal?.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toHaveLength(1); // nothing else started
  });
});
