import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { anon, as, createTestDb, rpc, signUp, user } from './helpers';
import { beerKey, breweryKey, normText } from '../../src/lib/normalize';

let pool: pg.Pool;
let drop: () => Promise<void>;
let jamie: string;
let sam: string;
let alex: string;
const CODE = 'amber-otter-hops-42';

beforeAll(async () => {
  ({ pool, drop } = await createTestDb());
});
afterAll(async () => {
  await drop?.();
});

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

function logPayload(overrides: Record<string, unknown> = {}) {
  return {
    id: randomUUID(),
    beer: { name: 'Punk IPA', brewery: 'BrewDog', style: 'IPA', abv: 5.4 },
    venue: { osm_type: 'node', osm_id: 123, name: 'The Crown', kind: 'pub', lat: 51.5, lng: -0.12 },
    rating: 7,
    volume_ml: 568,
    serve: 'keg',
    drunk_at: minutesAgo(5),
    lat: 51.5001,
    lng: -0.1201,
    accuracy_m: 18,
    ...overrides,
  };
}

describe('normalisation (SQL and TypeScript must agree)', () => {
  const samples: Array<[string, string]> = [
    ['BrewDog', 'Punk IPA'],
    ['Brewdog Brewing Co.', 'punk  ipa'],
    ['The Kernel Brewery', 'Table Beer'],
    ['Fuller, Smith & Turner', 'London Pride'],
    ['Fuller Smith and Turner', "London Pride (Cask)"],
    ['Timothy Taylor’s', "Landlord"],
    ['Brasserie d’Achouffe', 'La Chouffe'],
    ['Weihenstephan', 'Hefeweißbier'],
    ['Mikkeller', 'Beer Geek Brunch Weasel'],
    ['Ølfabrikken', 'Pølse Pils'],
    ['Brew York', 'Tonkoko'],
    ['York Brewery', 'Guzzler'],
    ['Brewing Co', 'Lager'],
    ['  Siren  Craft Brew ', 'Broken Dream'],
    ['Cervecería Modelo', 'Corona Extra'],
    ['Brouwerij 3 Fonteinen', 'Oude Geuze'],
    ['', ''],
  ];

  it('matches private.norm_text / brewery_key / beer_key for every sample', async () => {
    for (const [brewery, name] of samples) {
      const { rows } = await pool.query(
        'select private.norm_text($2) as n, private.brewery_key($1) as b, private.beer_key($1, $2) as k',
        [brewery, name],
      );
      expect({ n: rows[0].n, b: rows[0].b, k: rows[0].k }, `${brewery} / ${name}`).toEqual({
        n: normText(name),
        b: breweryKey(brewery),
        k: beerKey(brewery, name),
      });
    }
  });

  it('treats common spelling variants as one beer but keeps different breweries apart', () => {
    expect(beerKey('BrewDog', 'Punk IPA')).toBe(beerKey('Brewdog Brewing Co.', 'punk  ipa'));
    expect(beerKey('Fuller, Smith & Turner', 'London Pride')).toBe(beerKey('Fuller Smith and Turner', 'London Pride'));
    expect(breweryKey('Brew York')).not.toBe(breweryKey('York Brewery'));
    expect(breweryKey('Brewing Co')).toBe('brewing co');
  });
});

describe('sign-up', () => {
  it('refuses everyone while no invite code is set', async () => {
    await expect(signUp(pool, 'early@example.com', { invite_code: 'x', display_name: 'Early' })).rejects.toThrow(
      /no invite code/,
    );
    expect(await rpc(pool, anon, 'check_invite', { p_code: 'x' })).toEqual({ ok: false, reason: 'Sign-ups are closed.' });
  });

  it('needs the right code and gives each person the next colour slot', async () => {
    await pool.query(`insert into private.app_config (key, value) values ('invite_code', $1)`, [CODE]);
    expect(await rpc(pool, anon, 'check_invite', { p_code: 'wrong' })).toMatchObject({ ok: false });
    expect(await rpc(pool, anon, 'check_invite', { p_code: ` ${CODE.toUpperCase()} ` })).toEqual({ ok: true });
    await expect(signUp(pool, 'bad@example.com', { invite_code: 'nope', display_name: 'Bad' })).rejects.toThrow(
      /Invalid invite code/,
    );

    jamie = await signUp(pool, 'jamie@example.com', { invite_code: CODE, display_name: 'Jamie' });
    sam = await signUp(pool, 'sam@example.com', { invite_code: CODE, display_name: '  Sam ' });
    alex = await signUp(pool, 'alex@example.com', { invite_code: CODE });
    const { rows } = await pool.query('select id, display_name, colour_slot from public.profiles order by colour_slot');
    expect(rows).toEqual([
      { id: jamie, display_name: 'Jamie', colour_slot: 1 },
      { id: sam, display_name: 'Sam', colour_slot: 2 },
      { id: alex, display_name: 'alex', colour_slot: 3 },
    ]);
  });

  it('stops a fourth person once the group is full', async () => {
    expect(await rpc(pool, anon, 'check_invite', { p_code: CODE })).toMatchObject({ ok: false });
    await expect(signUp(pool, 'gatecrasher@example.com', { invite_code: CODE })).rejects.toThrow(/group is full/);
  });
});

describe('who can read and write', () => {
  it('anon can read nothing and call nothing but check_invite', async () => {
    await expect(as(pool, anon, 'select * from public.logs')).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'get_snapshot')).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'log_beer', { p: logPayload() })).rejects.toThrow(/permission denied/);
  });

  it('a signed-in stranger (no profile) sees nothing', async () => {
    const stranger = user(randomUUID());
    expect(await as(pool, stranger, 'select * from public.profiles')).toEqual([]);
    await expect(rpc(pool, stranger, 'get_snapshot')).rejects.toThrow(/group member/);
    await expect(rpc(pool, stranger, 'log_beer', { p: logPayload() })).rejects.toThrow(/group member/);
  });

  it('members read but cannot write to tables directly', async () => {
    expect((await as(pool, user(jamie), 'select * from public.profiles')).length).toBe(3);
    await expect(
      as(pool, user(jamie), `insert into public.beers (name, brewery, beer_key) values ('x','y','y|x')`),
    ).rejects.toThrow(/permission denied/);
    await expect(as(pool, user(jamie), `update public.settings set target = 1`)).rejects.toThrow(/permission denied/);
    await expect(as(pool, user(jamie), `select * from private.app_config`)).rejects.toThrow(/permission denied/);
  });
});

describe('log_beer', () => {
  it('creates the beer, the pub and the log, and is safe to retry', async () => {
    const p = logPayload();
    const first = await rpc(pool, user(jamie), 'log_beer', { p });
    expect(first.log).toMatchObject({ id: p.id, user_id: jamie, rating: 7, volume_ml: 568, serve: 'keg' });
    expect(first.beer).toMatchObject({ name: 'Punk IPA', brewery: 'BrewDog', style: 'IPA', abv: 5.4 });
    expect(first.venue).toMatchObject({ name: 'The Crown', osm_type: 'node', osm_id: 123 });

    const retry = await rpc(pool, user(jamie), 'log_beer', { p: { ...p, rating: 2 } });
    expect(retry.log.rating).toBe(7);
    const { rows } = await pool.query('select count(*)::int as n from public.logs where id = $1', [p.id]);
    expect(rows[0].n).toBe(1);
  });

  it('reuses an existing beer typed differently, and the same OpenStreetMap pub', async () => {
    const r = await rpc(pool, user(sam), 'log_beer', {
      p: logPayload({
        beer: { name: 'punk ipa', brewery: 'Brewdog Brewing Co.' },
        venue: { osm_type: 'node', osm_id: 123, name: 'Crown (renamed)', kind: 'pub' },
      }),
    });
    const { rows } = await pool.query('select count(*)::int as beers from public.beers');
    expect(rows[0].beers).toBe(1);
    expect(r.beer.name).toBe('Punk IPA');
    expect(r.venue.name).toBe('The Crown');
  });

  it("won't let someone reuse another person's log id", async () => {
    const p = logPayload();
    await rpc(pool, user(jamie), 'log_beer', { p });
    await expect(rpc(pool, user(sam), 'log_beer', { p })).rejects.toThrow(/belongs to someone else/);
  });

  it('keeps one Home per person and never stores coordinates there', async () => {
    const a = await rpc(pool, user(alex), 'log_beer', {
      p: logPayload({ beer: { name: 'Guinness Draught', brewery: 'Guinness' }, venue: { home: true } }),
    });
    const b = await rpc(pool, user(alex), 'log_beer', {
      p: logPayload({ beer: { name: 'Guinness Draught', brewery: 'Guinness' }, venue: { home: true } }),
    });
    const c = await rpc(pool, user(sam), 'log_beer', {
      p: logPayload({ beer: { name: 'Guinness Draught', brewery: 'Guinness' }, venue: { home: true } }),
    });
    expect(a.venue.id).toBe(b.venue.id);
    expect(c.venue.id).not.toBe(a.venue.id);
    expect(a.venue).toMatchObject({ kind: 'home', lat: null, lng: null });
    expect(a.log).toMatchObject({ lat: null, lng: null, accuracy_m: null });
  });

  it('accepts a beer first created offline (unknown id plus details)', async () => {
    const offlineId = randomUUID();
    const r = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ beer: { id: offlineId, name: 'Yakima Red', brewery: 'Meantime' } }),
    });
    expect(r.beer.id).toBe(offlineId);
    // the same offline beer typed again before syncing resolves to the same row
    const again = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ beer: { id: randomUUID(), name: 'yakima red', brewery: 'Meantime Brewing Company' } }),
    });
    expect(again.beer.id).toBe(offlineId);
  });

  it('validates what it stores', async () => {
    const bad = async (o: Record<string, unknown>) => rpc(pool, user(jamie), 'log_beer', { p: logPayload(o) });
    await expect(bad({ rating: 11 })).rejects.toThrow(/1 to 10/);
    await expect(bad({ rating: 0 })).rejects.toThrow(/1 to 10/);
    await expect(bad({ volume_ml: 0 })).rejects.toThrow(/measure/);
    await expect(bad({ drunk_at: new Date(Date.now() + 3_600_000).toISOString() })).rejects.toThrow(/future/);
    await expect(bad({ photo_path: `${sam}/x.jpg` })).rejects.toThrow(/own folder/);
    await expect(bad({ photo_path: `${jamie}/../x.jpg` })).rejects.toThrow(/own folder/);
    await expect(bad({ beer: { name: 'Mystery' } })).rejects.toThrow(/name and a brewery/);
    await expect(bad({ beer: { name: 'Big', brewery: 'Strong', abv: 99 } })).rejects.toThrow(/ABV/);
    await expect(bad({ serve: 'firehose' })).rejects.toThrow(/serve/);
    const ok = await bad({ photo_path: `${jamie}/abc.jpg`, thumb_path: `${jamie}/abc-t.jpg` });
    expect(ok.log.photo_path).toBe(`${jamie}/abc.jpg`);
  });
});

describe('editing and deleting', () => {
  it('only lets you change your own logs', async () => {
    const p = logPayload();
    await rpc(pool, user(sam), 'log_beer', { p });
    await expect(rpc(pool, user(jamie), 'update_log', { p: { id: p.id, rating: 1 } })).rejects.toThrow(/your own/);
    const r = await rpc(pool, user(sam), 'update_log', {
      p: { id: p.id, rating: 9, venue: { home: true }, beer: { name: 'Landlord', brewery: 'Timothy Taylor' } },
    });
    expect(r.log).toMatchObject({ rating: 9, lat: null, lng: null });
    expect(r.beer.name).toBe('Landlord');
    expect(r.venue.kind).toBe('home');
  });

  it('soft-deletes so other phones hear about it', async () => {
    const p = logPayload();
    await rpc(pool, user(sam), 'log_beer', { p });
    const before = await rpc(pool, user(jamie), 'get_snapshot');
    await expect(rpc(pool, user(jamie), 'delete_log', { p_id: p.id })).rejects.toThrow(/your own/);
    await rpc(pool, user(sam), 'delete_log', { p_id: p.id });
    await expect(rpc(pool, user(sam), 'delete_log', { p_id: p.id })).rejects.toThrow(/no longer exists/);

    const full = await rpc(pool, user(jamie), 'get_snapshot');
    expect(full.logs.find((l: any) => l.id === p.id)).toBeUndefined();
    const delta = await rpc(pool, user(jamie), 'get_snapshot', { p_since: before.server_time });
    expect(delta.full).toBe(false);
    expect(delta.logs.find((l: any) => l.id === p.id)?.deleted_at).toBeTruthy();
  });
});

describe('the shared beer list', () => {
  it('merges duplicates, moving every log and following old ids', async () => {
    const a = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ beer: { name: 'Hazy Jane', brewery: 'BrewDog' } }),
    });
    const b = await rpc(pool, user(sam), 'log_beer', {
      p: logPayload({ beer: { name: 'Hazey Jane', brewery: 'BrewDog', style: 'NEIPA', abv: 5 } }),
    });
    expect(a.beer.id).not.toBe(b.beer.id);

    const merged = await rpc(pool, user(alex), 'merge_beers', { p_from: b.beer.id, p_into: a.beer.id });
    expect(merged.beer).toMatchObject({ id: a.beer.id, style: 'NEIPA', abv: 5 });
    expect(merged.merged).toMatchObject({ id: b.beer.id, merged_into: a.beer.id, merged_by: alex });

    const { rows } = await pool.query('select count(*)::int as n from public.logs where beer_id = $1', [b.beer.id]);
    expect(rows[0].n).toBe(0);

    // a phone that still has the old id keeps working
    const late = await rpc(pool, user(sam), 'log_beer', { p: logPayload({ beer: { id: b.beer.id } }) });
    expect(late.beer.id).toBe(a.beer.id);
    await expect(rpc(pool, user(sam), 'merge_beers', { p_from: b.beer.id, p_into: a.beer.id })).rejects.toThrow(
      /already the same/,
    );
  });

  it('refuses an edit that would duplicate another beer', async () => {
    const a = await rpc(pool, user(jamie), 'log_beer', {
      p: logPayload({ beer: { name: 'Ghost Ship', brewery: 'Adnams' } }),
    });
    await rpc(pool, user(jamie), 'log_beer', { p: logPayload({ beer: { name: 'Broadside', brewery: 'Adnams' } }) });
    await expect(
      rpc(pool, user(sam), 'update_beer', { p: { id: a.beer.id, name: 'broadside' } }),
    ).rejects.toThrow(/Merge them instead/);
    const ok = await rpc(pool, user(sam), 'update_beer', { p: { id: a.beer.id, style: 'Pale Ale', abv: '4.5' } });
    expect(ok).toMatchObject({ style: 'Pale Ale', abv: 4.5 });
  });
});

describe('rules', () => {
  it('can be changed before the start and lock afterwards', async () => {
    const s = await rpc(pool, user(jamie), 'update_settings', { p: { target: 900, count_cider: false } });
    expect(s).toMatchObject({ target: 900, count_cider: false, updated_by: jamie });
    await expect(rpc(pool, user(jamie), 'update_settings', { p: { timezone: 'Mars/Olympus' } })).rejects.toThrow();
    await expect(rpc(pool, user(jamie), 'update_settings', { p: { max_members: 2 } })).rejects.toThrow(/already 3/);

    await pool.query(`update public.settings set starts_at = now() - interval '1 day'`);
    await expect(rpc(pool, user(jamie), 'update_settings', { p: { target: 5 } })).rejects.toThrow(/locked/);
    await pool.query(`update public.settings set starts_at = '2027-01-01T00:00:00Z', target = 1000, count_cider = true`);
  });
});

describe('profiles', () => {
  it('lets you rename yourself and change colour, nobody else', async () => {
    const p = await rpc(pool, user(sam), 'update_profile', { p_display_name: 'Sammy', p_colour_slot: 5 });
    expect(p).toMatchObject({ id: sam, display_name: 'Sammy', colour_slot: 5 });
    await expect(rpc(pool, user(sam), 'update_profile', { p_display_name: 'x', p_colour_slot: 9 })).rejects.toThrow();
  });
});

describe('photo storage policies', () => {
  const put = (who: string, name: string) =>
    as(pool, user(who), `insert into storage.objects (bucket_id, name, owner) values ('photos', $1, $2) returning name`, [
      name,
      who,
    ]);

  it('lets you upload only into your own folder', async () => {
    await expect(put(jamie, `${jamie}/one.jpg`)).resolves.toHaveLength(1);
    await expect(put(jamie, `${sam}/sneaky.jpg`)).rejects.toThrow(/row-level security/);
    await expect(put(jamie, `loose.jpg`)).rejects.toThrow(/row-level security/);
  });

  it('lets members see all photos and strangers none', async () => {
    const seen = await as(pool, user(sam), `select name from storage.objects where bucket_id = 'photos'`);
    expect(seen.map((r: any) => r.name)).toContain(`${jamie}/one.jpg`);
    expect(await as(pool, user(randomUUID()), `select name from storage.objects`)).toEqual([]);
    expect(await as(pool, anon, `select name from storage.objects`)).toEqual([]);
  });

  it('keeps the bucket private', async () => {
    const { rows } = await pool.query(`select public from storage.buckets where id = 'photos'`);
    expect(rows[0].public).toBe(false);
  });
});

describe('get_snapshot', () => {
  it('returns everything once, then only changes', async () => {
    const full = await rpc(pool, user(alex), 'get_snapshot');
    expect(full.full).toBe(true);
    expect(full.settings.target).toBe(1000);
    expect(full.profiles).toHaveLength(3);
    expect(full.beers.length).toBeGreaterThan(3);
    expect(full.logs.every((l: any) => l.deleted_at === null)).toBe(true);

    const p = logPayload({ beer: { name: 'Fresh One', brewery: 'Cloudwater' } });
    await rpc(pool, user(alex), 'log_beer', { p });
    const delta = await rpc(pool, user(alex), 'get_snapshot', { p_since: full.server_time });
    expect(delta.logs.map((l: any) => l.id)).toEqual([p.id]);
    expect(delta.beers.map((b: any) => b.name)).toEqual(['Fresh One']);
  });
});
