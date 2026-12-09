// Migration 0004: a place typed in by hand is linked to its map entry when a
// log picks it as that map place (the app sends the venue's id and the map
// place together).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { createTestDb, rpc, signUp, user } from './helpers';

let pool: pg.Pool;
let drop: () => Promise<void>;
let jamie: string;
let sam: string;

beforeAll(async () => {
  ({ pool, drop } = await createTestDb());
  await pool.query(`insert into private.app_config (key, value) values ('invite_code', 'link-test')`);
  jamie = await signUp(pool, 'jamie@example.com', { invite_code: 'link-test', display_name: 'Jamie' });
  sam = await signUp(pool, 'sam@example.com', { invite_code: 'link-test', display_name: 'Sam' });
});
afterAll(async () => {
  await drop?.();
});

// a spot in Sheffield; `north(m)` is m metres due north of it
const HERE = { lat: 53.3811, lng: -1.4893 };
const north = (m: number) => HERE.lat + m / 111_195;
let nextOsm = 9000;

function logPayload(venue: Record<string, unknown>, overrides: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    beer: { name: 'Moonshine', brewery: 'Abbeydale Brewery', style: 'Pale Ale', abv: 4.3 },
    venue,
    rating: 8,
    volume_ml: 568,
    serve: 'cask',
    drunk_at: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...overrides,
  };
}

/** A place typed in by hand, as the app sends it (pinned at the phone, or not). */
async function typedPlace(name: string, at: { lat: number; lng: number } | null, kind = 'pub', who = jamie) {
  const id = randomUUID();
  const r = await rpc(pool, user(who), 'log_beer', {
    p: logPayload({ id, name, kind, lat: at?.lat ?? null, lng: at?.lng ?? null }),
  });
  expect(r.venue).toMatchObject({ id, name, osm_type: null, osm_id: null });
  return id;
}

/** The app's payload when the group's venue is picked as a map place. */
function asMapPlace(venueId: string, name: string, metres: number, extra: Record<string, unknown> = {}) {
  return {
    id: venueId,
    osm_type: 'node',
    osm_id: nextOsm++,
    name,
    kind: 'pub',
    lat: north(metres),
    lng: HERE.lng,
    address: '3 Crookes, Sheffield',
    ...extra,
  };
}

const venue = async (id: string) =>
  (await pool.query(`select name, kind, osm_type, osm_id::float8 as osm_id, lat, lng, address from public.venues where id = $1`, [id]))
    .rows[0];
const venueCount = async () => (await pool.query(`select count(*)::int as n from public.venues`)).rows[0].n as number;

describe('linking a typed-in place to the map', () => {
  it('links a pinned place to the map place close by: map position and address, the group’s name', async () => {
    const id = await typedPlace('The Grindstone', { lat: north(40), lng: HERE.lng });
    const before = await venueCount();
    const ref = asMapPlace(id, 'The Grindstone', 0, { name: 'Grindstone' });
    const r = await rpc(pool, user(sam), 'log_beer', { p: logPayload(ref) });
    expect(r.log.venue_id).toBe(id);
    expect(r.venue).toMatchObject({ id, name: 'The Grindstone', osm_type: 'node', osm_id: ref.osm_id, address: '3 Crookes, Sheffield' });
    expect(await venue(id)).toMatchObject({ lat: north(0), lng: HERE.lng, kind: 'pub' });
    expect(await venueCount()).toBe(before);

    // from now on the map place finds the same venue, by its link
    const again = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ osm_type: 'node', osm_id: ref.osm_id, name: 'The Grindstone', kind: 'pub', lat: north(0), lng: HERE.lng }),
    });
    expect(again.log.venue_id).toBe(id);
  });

  it('links a place that was typed in with no position', async () => {
    const id = await typedPlace('Cobden View', null);
    const ref = asMapPlace(id, 'Cobden View', 2000);
    await rpc(pool, user(jamie), 'log_beer', { p: logPayload(ref) });
    expect(await venue(id)).toMatchObject({ osm_type: 'node', osm_id: ref.osm_id, lat: north(2000), lng: HERE.lng });
  });

  it('takes the map’s kind only for a place typed in as “other”, and keeps an address it already has', async () => {
    const other = await typedPlace('Shakespeare’s', null, 'other');
    await rpc(pool, user(jamie), 'log_beer', { p: logPayload(asMapPlace(other, 'Shakespeares', 10, { kind: 'pub' })) });
    expect((await venue(other)).kind).toBe('pub');

    const bar = await typedPlace('Bar Stewards', null, 'bar');
    await pool.query(`update public.venues set address = 'Our own note' where id = $1`, [bar]);
    await rpc(pool, user(jamie), 'log_beer', { p: logPayload(asMapPlace(bar, 'Bar Stewards', 10, { kind: 'pub' })) });
    expect(await venue(bar)).toMatchObject({ kind: 'bar', address: 'Our own note' });
  });

  it('won’t link a pinned place to a map place more than 500 m from it', async () => {
    const id = await typedPlace('The Crown', { lat: HERE.lat, lng: HERE.lng });
    const r = await rpc(pool, user(jamie), 'log_beer', { p: logPayload(asMapPlace(id, 'The Crown', 650)) });
    expect(r.log.venue_id).toBe(id);
    expect(await venue(id)).toMatchObject({ osm_type: null, osm_id: null, lat: HERE.lat });
  });

  it('won’t take a map place another venue already has', async () => {
    const linked = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ osm_type: 'node', osm_id: 777, name: 'The Fat Cat', kind: 'pub', lat: north(5), lng: HERE.lng }),
    });
    const id = await typedPlace('Fat Cat', { lat: north(10), lng: HERE.lng });
    const r = await rpc(pool, user(sam), 'log_beer', { p: logPayload(asMapPlace(id, 'Fat Cat', 5, { osm_id: 777 })) });
    expect(r.log.venue_id).toBe(id);
    expect(await venue(id)).toMatchObject({ osm_id: null });
    expect(linked.venue.osm_id).toBe(777);
  });

  it('keeps the link a venue already has', async () => {
    const r1 = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ osm_type: 'way', osm_id: 888, name: 'The Closed Shop', kind: 'pub', lat: north(0), lng: HERE.lng }),
    });
    const id = r1.venue.id as string;
    await rpc(pool, user(jamie), 'log_beer', { p: logPayload(asMapPlace(id, 'The Closed Shop', 3)) });
    expect(await venue(id)).toMatchObject({ osm_type: 'way', osm_id: 888 });
  });

  it('never links Home', async () => {
    const r = await rpc(pool, user(sam), 'log_beer', { p: logPayload({ home: true }) });
    const home = r.venue.id as string;
    await rpc(pool, user(sam), 'log_beer', { p: logPayload(asMapPlace(home, 'Home', 0)) });
    expect(await venue(home)).toMatchObject({ kind: 'home', osm_id: null, lat: null, lng: null });
  });

  it('ignores a map place it can’t read, and still saves the log', async () => {
    const id = await typedPlace('The Rutland', null);
    const bad = [
      { osm_type: 'shop' },
      { osm_id: 'not a number' },
      { osm_id: 1e30 },
      { osm_id: -5 },
      { lat: 95 },
      { lat: '53.38' },
      { lng: null },
    ];
    for (const extra of bad) {
      const r = await rpc(pool, user(jamie), 'log_beer', { p: logPayload(asMapPlace(id, 'The Rutland', 0, extra)) });
      expect(r.log.venue_id).toBe(id);
    }
    expect(await venue(id)).toMatchObject({ osm_type: null, osm_id: null });
  });

  it('links on an edit too, and phones get the linked venue in their next snapshot', async () => {
    const id = await typedPlace('The York', null, 'pub', sam);
    const p = logPayload({ id, name: 'The York', kind: 'pub' });
    await rpc(pool, user(sam), 'log_beer', { p });
    const before = await rpc(pool, user(jamie), 'get_snapshot');
    const ref = asMapPlace(id, 'The York', 0, { address: '247 Fulwood Road, Sheffield' });
    const r = await rpc(pool, user(sam), 'update_log', { p: { id: p.id, venue: ref } });
    expect(r.venue).toMatchObject({ id, osm_id: ref.osm_id, address: '247 Fulwood Road, Sheffield' });
    const delta = await rpc(pool, user(jamie), 'get_snapshot', { p_since: before.server_time });
    expect(delta.venues.map((v: { id: string }) => v.id)).toContain(id);
  });

  it('with an id it doesn’t know, still finds or makes the venue by its map place (as before)', async () => {
    const known = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ osm_type: 'node', osm_id: 999, name: 'Hallamshire House', kind: 'pub', lat: north(1), lng: HERE.lng }),
    });
    const r = await rpc(pool, user(sam), 'log_beer', { p: logPayload(asMapPlace(randomUUID(), 'Hallamshire House', 1, { osm_id: 999 })) });
    expect(r.log.venue_id).toBe(known.venue.id);

    const fresh = randomUUID();
    const made = await rpc(pool, user(sam), 'log_beer', { p: logPayload(asMapPlace(fresh, 'The Blind Monkey', 1)) });
    expect(made.venue).toMatchObject({ id: fresh, name: 'The Blind Monkey', osm_type: 'node' });
  });
});
