import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { anon, as, createTestDb, rpc, signUp, user } from './helpers';

let pool: pg.Pool;
let drop: () => Promise<void>;
let jamie: string;
let sam: string;

beforeAll(async () => {
  ({ pool, drop } = await createTestDb());
  await pool.query(`insert into private.app_config (key, value) values ('invite_code', 'places-test')`);
  jamie = await signUp(pool, 'jamie@example.com', { invite_code: 'places-test', display_name: 'Jamie' });
  sam = await signUp(pool, 'sam@example.com', { invite_code: 'places-test', display_name: 'Sam' });
});
afterAll(async () => {
  await drop?.();
});

// Places due north of a spot in Leeds, `m` metres away.
const HERE = { lat: 53.7997, lng: -1.5492 };
const north = (m: number) => HERE.lat + m / 111_195;
let nextId = 5000;
const place = (name: string, metres: number, extra: Record<string, unknown> = {}) => ({
  osm_type: 'node',
  osm_id: nextId++,
  name,
  kind: 'pub',
  lat: north(metres),
  lng: HERE.lng,
  address: null,
  ...extra,
});
const near = (who = user(sam), radius = 500, at = HERE) =>
  rpc<Array<{ name: string }>>(pool, who, 'map_places_near', { p_lat: at.lat, p_lng: at.lng, p_radius: radius });
const names = (rows: Array<{ name: string }>) => rows.map((r) => r.name);

describe('who can see and change map places', () => {
  it('anon can do nothing', async () => {
    await expect(as(pool, anon, 'select * from public.map_places')).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'save_map_places', { p_places: [place('The Crown', 10)] })).rejects.toThrow(/permission denied/);
    await expect(near(anon)).rejects.toThrow(/permission denied/);
  });

  it('a signed-in stranger (no profile) sees and saves nothing', async () => {
    const stranger = user(randomUUID());
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [place('Stranger Test', 20)] });
    expect(await as(pool, stranger, 'select * from public.map_places')).toEqual([]);
    await expect(near(stranger)).rejects.toThrow(/group member/);
    await expect(rpc(pool, stranger, 'save_map_places', { p_places: [] })).rejects.toThrow(/group member/);
  });

  it('members read but cannot write to the table directly', async () => {
    expect((await as(pool, user(sam), 'select * from public.map_places')).length).toBeGreaterThan(0);
    await expect(
      as(pool, user(sam), `insert into public.map_places (osm_type, osm_id, name, kind, lat, lng) values ('node', 1, 'x', 'pub', 0, 0)`),
    ).rejects.toThrow(/permission denied/);
    await expect(as(pool, user(sam), `delete from public.map_places`)).rejects.toThrow(/permission denied/);
  });

  it('keeps no record of who found a place or where they were', async () => {
    const cols = await pool.query(
      `select column_name from information_schema.columns where table_schema = 'public' and table_name = 'map_places' order by ordinal_position`,
    );
    expect(cols.rows.map((r) => r.column_name)).toEqual(['osm_type', 'osm_id', 'name', 'kind', 'lat', 'lng', 'address', 'seen_on']);
  });
});

describe('save_map_places', () => {
  it('adds places, and refreshes ones it already has', async () => {
    const crown = place('The Crown', 30, { address: '1 Briggate, Leeds' });
    expect(await rpc(pool, user(jamie), 'save_map_places', { p_places: [crown, place('North Bar', 110, { kind: 'bar' })] })).toEqual({
      saved: 2,
      skipped: 0,
    });
    await pool.query(`update public.map_places set seen_on = current_date - 30 where osm_id = $1`, [crown.osm_id]);
    await rpc(pool, user(sam), 'save_map_places', { p_places: [{ ...crown, name: '  The Crown Inn ', address: null }] });
    const row = (await pool.query(`select name, address, seen_on = current_date as today from public.map_places where osm_id = $1`, [crown.osm_id])).rows[0];
    expect(row).toEqual({ name: 'The Crown Inn', address: null, today: true });
  });

  it('skips malformed places instead of losing the rest', async () => {
    const good = place('Good Pub', 60);
    // sent as JSON text, the way a phone sends it, so 1e400 arrives as a number too big for the table
    const batch = JSON.stringify([
        good,
        place('Home Sweet Home', 10, { kind: 'home' }),
        place('   ', 10),
        place('Bad Type', 10, { osm_type: 'area' }),
        place('Half Id', 10, { osm_id: 1.5 }),
        place('Text Lat', 10, { lat: '53.8' }),
        place('Off The Map', 10, { lat: 91 }),
        place('Too Far Out', 10, { lng: 'HUGE' }),
        { name: 'No Id', kind: 'pub', lat: 1, lng: 1 },
        'not a place',
        null,
    ]).replace('"HUGE"', '1e400');
    const r = await rpc(pool, user(jamie), 'save_map_places', { p_places: batch });
    expect(r).toEqual({ saved: 1, skipped: 10 });
    expect((await pool.query(`select name from public.map_places where name = 'Good Pub'`)).rows).toHaveLength(1);
  });

  it('keeps a place whose address is too long, without the address', async () => {
    const long = place('Long Address Arms', 70, { address: 'x'.repeat(201) });
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [long] });
    expect((await pool.query(`select address from public.map_places where osm_id = $1`, [long.osm_id])).rows).toEqual([{ address: null }]);
  });

  it('copes with the same place twice in one lookup', async () => {
    const twice = place('Twice Inn', 80);
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [twice, { ...twice, name: 'Twice Inn (renamed)' }] });
    expect((await pool.query(`select name from public.map_places where osm_id = $1`, [twice.osm_id])).rows).toEqual([{ name: 'Twice Inn (renamed)' }]);
  });

  it('refuses anything but a list of up to 100', async () => {
    await expect(rpc(pool, user(jamie), 'save_map_places', { p_places: { name: 'x' } })).rejects.toThrow(/must be a list/);
    const many = Array.from({ length: 101 }, (_, i) => place(`Pub ${i}`, 10));
    await expect(rpc(pool, user(jamie), 'save_map_places', { p_places: many })).rejects.toThrow(/Up to 100/);
  });

  it('drops places nobody has found for a year', async () => {
    const old = place('Closed Down', 90);
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [old] });
    await pool.query(`update public.map_places set seen_on = current_date - 366 where osm_id = $1`, [old.osm_id]);
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [] });
    expect((await pool.query(`select 1 from public.map_places where osm_id = $1`, [old.osm_id])).rows).toEqual([]);
  });
});

describe('map_places_near', () => {
  it('gives the places within the radius, nearest first, in the shape the app uses', async () => {
    const rows = await near(user(sam), 250);
    expect(names(rows)).toEqual(['Stranger Test', 'The Crown Inn', 'Good Pub', 'Long Address Arms', 'Twice Inn (renamed)', 'North Bar']);
    expect(rows[1]).toEqual({ osm_type: 'node', osm_id: expect.any(Number), name: 'The Crown Inn', kind: 'pub', lat: north(30), lng: HERE.lng, address: null });
    expect(names(await near(user(sam), 100))).not.toContain('North Bar');
  });

  it('looks no further than 1 km, and no closer than 50 m', async () => {
    const far = place('Far Tap', 1500);
    const edge = place('Edge Tap', 990);
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [far, edge] });
    const wide = names(await near(user(sam), 5000));
    expect(wide).toContain('Edge Tap');
    expect(wide).not.toContain('Far Tap');
    expect(names(await near(user(sam), 1))).toEqual(['Stranger Test', 'The Crown Inn']); // 20 m and 30 m
  });

  it('leaves out places nobody has found for a year, and answers [] when there are none', async () => {
    const stale = place('Stale Tap', 40);
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [stale] });
    await pool.query(`update public.map_places set seen_on = current_date - 366 where osm_id = $1`, [stale.osm_id]);
    expect(names(await near())).not.toContain('Stale Tap');
    expect(await near(user(sam), 500, { lat: 51.5, lng: -0.12 })).toEqual([]);
  });

  it('needs a position', async () => {
    await expect(rpc(pool, user(sam), 'map_places_near', { p_lat: null, p_lng: 1 })).rejects.toThrow(/position/);
    await expect(rpc(pool, user(sam), 'map_places_near', { p_lat: 95, p_lng: 1 })).rejects.toThrow(/position/);
  });

  it('works across the meridian and far north', async () => {
    const greenwich = { lat: 51.4779, lng: 0 };
    const west = { osm_type: 'way', osm_id: nextId++, name: 'Meridian West', kind: 'bar', lat: greenwich.lat, lng: -0.001, address: null };
    const east = { osm_type: 'way', osm_id: nextId++, name: 'Meridian East', kind: 'bar', lat: greenwich.lat, lng: 0.002, address: null };
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [west, east] });
    expect(names(await near(user(sam), 250, greenwich))).toEqual(['Meridian West', 'Meridian East']);
    const lerwick = { lat: 60.155, lng: -1.145 };
    const shetland = { osm_type: 'node', osm_id: nextId++, name: 'Lerwick Lounge', kind: 'pub', lat: lerwick.lat, lng: lerwick.lng + 0.004, address: null };
    await rpc(pool, user(jamie), 'save_map_places', { p_places: [shetland] }); // about 220 m east
    expect(names(await near(user(sam), 250, lerwick))).toEqual(['Lerwick Lounge']);
    expect(names(await near(user(sam), 200, lerwick))).toEqual([]);
  });
});
