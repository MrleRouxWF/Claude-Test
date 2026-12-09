import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  asPostcode,
  beerIsRecent,
  distanceText,
  fetchOsmPlaces,
  findPostcode,
  mergePlaces,
  NoPlacesError,
  osmKind,
  overpassQuery,
  overpassSource,
  parseOverpass,
  parsePhoton,
  parsePlaceMemory,
  parseSharedPlaces,
  PHOTON_SEARCH,
  phoneIsAt,
  photonSearchUrl,
  photonSource,
  photonUrl,
  placeCandidates,
  placesNear,
  rankCandidates,
  rememberPlaces,
  searchPlacesByName,
  searchRadius,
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

  it('asks a server that turned the query away once more, a moment later, and takes that answer', async () => {
    vi.useFakeTimers();
    let asked = 0;
    const calls = stubFetch({
      'overpass-api.de': () => (++asked === 1 ? json({}, 502) : json({ elements: [crownEl] })),
      'photon.komoot.io': () => 'hang',
    });
    const result = fetchOsmPlaces(here);
    await vi.advanceTimersByTimeAsync(1999);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io']); // the next one at once
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual([crown]);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io', 'overpass-api.de']);
    expect(calls[1].init.signal?.aborted).toBe(true);
  });

  it('when every service fails, says why for each', async () => {
    vi.useFakeTimers();
    let asked = 0;
    const calls = stubFetch({
      'overpass-api.de': () => json({}, 502),
      'photon.komoot.io': () => new TypeError('Load failed'),
      'slow.example': () => (++asked === 1 ? json({}, 503) : 'hang'),
    });
    const sources = [
      overpassSource('overpass-api.de', 'https://overpass-api.de/api/interpreter'),
      overpassSource('slow.example', 'https://slow.example/api/interpreter'),
    ];
    // the default sources: each turned away twice
    const result = fetchOsmPlaces(here);
    const check = expect(result).rejects.toEqual(new NoPlacesError(['overpass-api.de: error 502 (twice)', 'photon.komoot.io: couldn’t connect (twice)']));
    await vi.advanceTimersByTimeAsync(2000);
    await check;
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io', 'overpass-api.de', 'photon.komoot.io']);
    // a second try that fails differently says both
    const second = fetchOsmPlaces(here, undefined, sources);
    const check2 = expect(second).rejects.toHaveProperty('reasons', ['overpass-api.de: error 502 (twice)', 'slow.example: error 503, then no answer in time']);
    await vi.advanceTimersByTimeAsync(2000 + 12_000);
    await check2;
  });

  it('doesn’t ask again after a rate limit, an unreadable answer or a query the server gave up on', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({
      'overpass-api.de': () => json({}, 429),
      'photon.komoot.io': () => new Response('<html>', { status: 200 }),
      'gave-up.example': () => json({ elements: [], remark: 'runtime error: Query run out of memory using about 64 MB of RAM.' }),
    });
    const sources = [
      overpassSource('overpass-api.de', 'https://overpass-api.de/api/interpreter'),
      photonSource('photon.komoot.io', 'https://photon.komoot.io/reverse'),
      overpassSource('gave-up.example', 'https://gave-up.example/api/interpreter'),
    ];
    await expect(fetchOsmPlaces(here, undefined, sources)).rejects.toHaveProperty('reasons', [
      'overpass-api.de: busy (429)',
      'photon.komoot.io: unreadable answer',
      'gave-up.example: gave up (busy)',
    ]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toHaveLength(3);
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

  it('drops a second try that was waiting when the log screen closes', async () => {
    vi.useFakeTimers();
    const calls = stubFetch({ 'overpass-api.de': () => json({}, 502), 'photon.komoot.io': () => 'hang' });
    const ctrl = new AbortController();
    const result = fetchOsmPlaces(here, ctrl.signal);
    const check = expect(result).rejects.toThrow(/abort/i);
    await vi.advanceTimersByTimeAsync(500);
    ctrl.abort();
    await check;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls.map((c) => c.host)).toEqual(['overpass-api.de', 'photon.komoot.io']);
  });
});

describe('places remembered on the phone', () => {
  const DAY = 24 * 3600_000;
  const now = Date.parse('2027-01-08T21:00:00Z');
  const here = at(20);

  it('keeps the places, never where the phone was', () => {
    const crown = osm('The Crown', 40);
    const memory = rememberPlaces({}, [crown], now);
    // the place and when it was last found: nothing else (rememberPlaces is never given the phone's position)
    expect(Object.values(memory)).toEqual([{ ...crown, seen: now }]);
  });

  it('gives back the places within the search radius', () => {
    const near = osm('Near', 200);
    const edge = osm('Edge', searchRadius(here) - 5);
    const far = osm('Far', searchRadius(here) + 50);
    const memory = rememberPlaces({}, [near, edge, far], now);
    expect(placesNear(memory, here, now).map((p) => p.name)).toEqual(['Near', 'Edge']);
    // a poor fix looks wider, as a lookup would
    expect(placesNear(memory, at(400), now).map((p) => p.name)).toEqual(['Near', 'Edge', 'Far']);
  });

  it('refreshes places found again, and forgets ones not seen for 90 days', () => {
    const old = osm('Closed Down', 50);
    const kept = osm('Still Open', 60);
    let memory = rememberPlaces({}, [old, kept], now - 91 * DAY);
    memory = rememberPlaces(memory, [{ ...kept, name: 'Still Open (renamed)' }], now - 2 * DAY);
    expect(placesNear(memory, here, now).map((p) => p.name)).toEqual(['Still Open (renamed)']);
    expect(Object.keys(rememberPlaces(memory, [], now))).toEqual([`node/${kept.osm_id}`]);
  });

  it('ignores anything stored that isn’t a whole place', () => {
    const crown = { ...osm('The Crown', 40), seen: now };
    const stored = JSON.stringify({ a: crown, b: null, c: { ...crown, lat: 'x' }, d: { name: 'No id' }, e: 7 });
    expect(parsePlaceMemory(stored)).toEqual({ a: crown });
    expect(parsePlaceMemory('not json')).toEqual({});
    expect(parsePlaceMemory('[1,2]')).toEqual({});
    expect(parsePlaceMemory(null)).toEqual({});
    expect(placesNear(parsePlaceMemory(stored), here, now).map((p) => p.name)).toEqual(['The Crown']);
  });

  it('keeps the 1,500 seen most recently', () => {
    const many = Array.from({ length: 1600 }, (_, i) => osm(`Pub ${i}`, 10));
    let memory = rememberPlaces({}, many.slice(0, 100), now - DAY);
    memory = rememberPlaces(memory, many.slice(100), now);
    const names = Object.values(memory).map((p) => p.name);
    expect(names).toHaveLength(1500);
    expect(names).not.toContain('Pub 99');
    expect(names).toContain('Pub 1599');
  });
});

describe('places shared by the group', () => {
  it('takes whole places from the group’s list, and nothing else', () => {
    const crown = osm('The Crown', 40);
    const answer = [
      { ...crown, name: ' The Crown ' },
      { ...osm('Home?', 10), kind: 'home' },
      { ...osm('No Id', 10), osm_id: '12' },
      { ...osm('Text Lat', 10), lat: '53.8' },
      { ...osm('Odd Type', 10), osm_type: 'area' },
      null,
    ];
    expect(parseSharedPlaces(answer)).toEqual([crown]);
    expect(parseSharedPlaces({ message: 'not found' })).toEqual([]);
    expect(parseSharedPlaces(null)).toEqual([]);
  });

  it('merges lists, each place once, the first list’s copy winning', () => {
    const crown = osm('The Crown', 40);
    const bar = osm('North Bar', 110, 'bar');
    const tap = osm('Tap Room', 200, 'brewery');
    expect(mergePlaces([crown, bar], [{ ...bar, name: 'North Bar (renamed)' }, tap], [crown])).toEqual([crown, bar, tap]);
    expect(mergePlaces([], [])).toEqual([]);
  });
});

describe('finding a place that isn’t around the phone', () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const hang = (_url: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads a UK postcode however it’s typed', () => {
    expect(asPostcode('ls63he')).toBe('LS6 3HE');
    expect(asPostcode(' LS6  3HE ')).toBe('LS6 3HE');
    expect(asPostcode('sw1a 1aa')).toBe('SW1A 1AA');
    expect(asPostcode('M11AE')).toBe('M1 1AE');
    expect(asPostcode('EC1A1BB')).toBe('EC1A 1BB');
    for (const not of ['LS6', 'The Crown', 'LS6 3H', '123 456', '', 'LS6 3HE X']) expect(asPostcode(not)).toBeNull();
  });

  it('looks up where a postcode is, and says when it isn’t one in use', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', (url: string) => {
      urls.push(url);
      if (url.endsWith('/LS6%203HE')) return Promise.resolve(json({ status: 200, result: { postcode: 'LS6 3HE', latitude: 53.8196, longitude: -1.5768 } }));
      if (url.endsWith('/ZZ1%201ZZ')) return Promise.resolve(json({ status: 404, error: 'Postcode not found' }, 404));
      if (url.endsWith('/GY1%201AA')) return Promise.resolve(json({ status: 200, result: { postcode: 'GY1 1AA', latitude: null, longitude: null } }));
      return Promise.resolve(json({ status: 500 }, 500));
    });
    expect(await findPostcode('LS6 3HE')).toEqual({ postcode: 'LS6 3HE', lat: 53.8196, lng: -1.5768 });
    expect(urls[0]).toBe('https://api.postcodes.io/postcodes/LS6%203HE');
    expect(await findPostcode('ZZ1 1ZZ')).toBeNull();
    expect(await findPostcode('GY1 1AA')).toBeNull(); // a postcode with no location
    await expect(findPostcode('B1 1AA')).rejects.toThrow('error 500');
  });

  it('gives up on a lookup that takes too long, but a closed screen is a cancel, not a failure', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', hang);
    const slow = expect(findPostcode('LS6 3HE')).rejects.toThrow('no answer in time');
    await vi.advanceTimersByTimeAsync(8_000);
    await slow;
    const ctrl = new AbortController();
    const closed = expect(searchPlacesByName('Crown', null, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
    ctrl.abort();
    await closed;
  });

  it('searches the map by name, sending the phone’s position only to about a kilometre', () => {
    const url = new URL(photonSearchUrl(PHOTON_SEARCH, '  Crown Headingley ', { lat: 53.799712, lng: -1.549234, accuracy: 20 }));
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api');
    expect([url.searchParams.get('q'), url.searchParams.get('lat'), url.searchParams.get('lon')]).toEqual(['Crown Headingley', '53.80', '-1.55']);
    expect(url.searchParams.getAll('osm_tag')).toContain('amenity:pub');
    expect(new URL(photonSearchUrl(PHOTON_SEARCH, 'Crown', null)).searchParams.has('lat')).toBe(false);
  });

  it('keeps the places a search finds, and nothing else', async () => {
    const street = { geometry: { coordinates: [-1.55, 53.8] }, properties: { osm_type: 'W', osm_id: 77, osm_key: 'highway', osm_value: 'residential', name: 'Crown Street' } };
    const pub = {
      geometry: { coordinates: [-1.5768, 53.8196] },
      properties: { osm_type: 'N', osm_id: 3001, osm_key: 'amenity', osm_value: 'pub', name: 'The Cricketers', street: 'Cardigan Road', city: 'Leeds' },
    };
    vi.stubGlobal('fetch', () => Promise.resolve(json({ features: [street, pub] })));
    expect(await searchPlacesByName('Cricketers', null)).toEqual([
      { osm_type: 'node', osm_id: 3001, name: 'The Cricketers', kind: 'pub', lat: 53.8196, lng: -1.5768, address: 'Cardigan Road, Leeds' },
    ]);
    // a search that finds only a street found nothing: that's an answer, not a failure
    vi.stubGlobal('fetch', () => Promise.resolve(json({ features: [street] })));
    expect(await searchPlacesByName('Crown Street', null)).toEqual([]);
  });

  it('shows a place the group already has as the group’s, measured from the phone', () => {
    const known = venue('v-crown', 'The Crown (Briggate)', { osm_type: 'node', osm_id: 1001, lat: 53.79985, lng: -1.54915 });
    const crown: OsmPlace = { osm_type: 'node', osm_id: 1001, name: 'The Crown', kind: 'pub', lat: 53.79985, lng: -1.54915, address: null };
    const far = osm('Crown & Anchor', 5000);
    const rows = placeCandidates([crown, far, crown], [known], at(20));
    expect(rows.map((r) => [r.key, r.name])).toEqual([
      ['v:v-crown', 'The Crown (Briggate)'],
      [`o:node/${far.osm_id}`, 'Crown & Anchor'],
    ]);
    expect(rows[1].distance).toBeCloseTo(5000, -1);
    expect(placeCandidates([far], [], null)[0].distance).toBe(Infinity);
  });
});

describe('whether the phone is where the beer was', () => {
  const now = Date.parse('2027-03-06T21:00:00Z');
  const ago = (min: number) => now - min * 60_000;
  const pub = { lat: north(60), lng: HERE.lng };

  it('is, for a beer from the last few hours at a place within reach', () => {
    expect(phoneIsAt(pub, at(20), now, now)).toBe(true);
    expect(phoneIsAt(pub, at(20), ago(200), now)).toBe(true); // still in the pub after a long session
  });

  it('isn’t, for a beer from earlier than that, wherever the phone is', () => {
    expect(phoneIsAt(pub, at(20), ago(5 * 60), now)).toBe(false);
    expect(phoneIsAt(pub, at(20), ago(24 * 60), now)).toBe(false);
    expect(beerIsRecent(ago(10), now)).toBe(true);
    expect(beerIsRecent(ago(5 * 60), now)).toBe(false);
    expect(beerIsRecent(Number.NaN, now)).toBe(false);
  });

  it('isn’t, for a place out of reach of the phone or with no position', () => {
    expect(phoneIsAt({ lat: north(400), lng: HERE.lng }, at(20), now, now)).toBe(false);
    expect(phoneIsAt({ lat: north(400), lng: HERE.lng }, at(300), now, now)).toBe(true); // a vague fix reaches further
    expect(phoneIsAt({ lat: null, lng: null }, at(20), now, now)).toBe(false);
    expect(phoneIsAt(pub, null, now, now)).toBe(false);
  });

  it('for a place typed in by hand, only for a beer from about now', () => {
    expect(phoneIsAt('typed', at(20), ago(10), now)).toBe(true);
    expect(phoneIsAt('typed', at(20), ago(45), now)).toBe(false);
    expect(phoneIsAt('typed', null, now, now)).toBe(false);
  });
});
