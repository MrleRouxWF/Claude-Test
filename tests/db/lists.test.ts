import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { anon, as, createTestDb, rpc, signUp, user } from './helpers';
import { beerKey } from '../../src/lib/normalize';

let pool: pg.Pool;
let drop: () => Promise<void>;
let jamie: string;
let sam: string;

beforeAll(async () => {
  ({ pool, drop } = await createTestDb());
  await pool.query(`insert into private.app_config (key, value) values ('invite_code', 'lists-test')`);
  jamie = await signUp(pool, 'jamie@example.com', { invite_code: 'lists-test', display_name: 'Jamie' });
  sam = await signUp(pool, 'sam@example.com', { invite_code: 'lists-test', display_name: 'Sam' });
});
afterAll(async () => {
  await drop?.();
});

const festival = (overrides: Record<string, unknown> = {}) => ({
  id: randomUUID(),
  name: 'Leeds Beer Festival',
  note: 'Cask bar is upstairs',
  items: [
    { name: 'Jaipur', brewery: 'Thornbridge', style: 'IPA', abv: 5.9 },
    { name: 'Landlord', brewery: 'Timothy Taylor', style: 'Bitter', abv: 4.3 },
    { name: 'Three Swords', brewery: 'Kirkstall' },
  ],
  ...overrides,
});

describe('who can see and change lists', () => {
  it('anon can do nothing', async () => {
    await expect(as(pool, anon, 'select * from public.beer_lists')).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'get_lists')).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'save_beer_list', { p: festival() })).rejects.toThrow(/permission denied/);
    await expect(rpc(pool, anon, 'delete_beer_list', { p_id: randomUUID() })).rejects.toThrow(/permission denied/);
  });

  it('a signed-in stranger (no profile) sees and saves nothing', async () => {
    const stranger = user(randomUUID());
    await rpc(pool, user(jamie), 'save_beer_list', { p: festival() });
    expect(await as(pool, stranger, 'select * from public.beer_lists')).toEqual([]);
    expect(await as(pool, stranger, 'select * from public.beer_list_items')).toEqual([]);
    await expect(rpc(pool, stranger, 'get_lists')).rejects.toThrow(/group member/);
    await expect(rpc(pool, stranger, 'save_beer_list', { p: festival() })).rejects.toThrow(/group member/);
  });

  it('members read but cannot write to the tables directly', async () => {
    expect((await as(pool, user(sam), 'select * from public.beer_lists')).length).toBeGreaterThan(0);
    await expect(as(pool, user(sam), `insert into public.beer_lists (name) values ('sneaky')`)).rejects.toThrow(/permission denied/);
    await expect(as(pool, user(sam), `delete from public.beer_list_items`)).rejects.toThrow(/permission denied/);
    await expect(as(pool, user(sam), `select private.list_bundle(gen_random_uuid())`)).rejects.toThrow(/permission denied/);
  });
});

describe('save_beer_list', () => {
  it('saves a list in order, with the same beer keys the app uses', async () => {
    const p = festival();
    const saved = await rpc(pool, user(jamie), 'save_beer_list', { p });
    expect(saved).toMatchObject({ id: p.id, name: 'Leeds Beer Festival', note: 'Cask bar is upstairs', item_count: 3, created_by: jamie });
    expect(saved.items).toEqual([
      { pos: 0, name: 'Jaipur', brewery: 'Thornbridge', style: 'IPA', abv: 5.9, beer_key: beerKey('Thornbridge', 'Jaipur') },
      { pos: 1, name: 'Landlord', brewery: 'Timothy Taylor', style: 'Bitter', abv: 4.3, beer_key: beerKey('Timothy Taylor', 'Landlord') },
      { pos: 2, name: 'Three Swords', brewery: 'Kirkstall', style: null, abv: null, beer_key: beerKey('Kirkstall', 'Three Swords') },
    ]);
  });

  it('keeps a beer listed twice once, however it was typed', async () => {
    const saved = await rpc(pool, user(jamie), 'save_beer_list', {
      p: festival({
        items: [
          { name: 'Jaipur', brewery: 'Thornbridge Brewery' },
          { name: 'Bitter', brewery: 'Black Sheep' },
          { name: 'jaipur', brewery: 'Thornbridge' },
        ],
      }),
    });
    expect(saved.items.map((i: { name: string; pos: number }) => [i.pos, i.name])).toEqual([
      [0, 'Jaipur'],
      [1, 'Bitter'],
    ]);
    expect(saved.item_count).toBe(2);
  });

  it('lets anyone in the group replace a list, items and all', async () => {
    const p = festival();
    await rpc(pool, user(jamie), 'save_beer_list', { p });
    const changed = await rpc(pool, user(sam), 'save_beer_list', {
      p: { ...p, name: 'Leeds Beer Fest 2027', note: '', items: [{ name: 'Wild Swan', brewery: 'Thornbridge', abv: 3.5 }] },
    });
    expect(changed).toMatchObject({ name: 'Leeds Beer Fest 2027', note: null, item_count: 1, created_by: jamie, updated_by: sam });
    const { rows } = await pool.query('select name from public.beer_list_items where list_id = $1', [p.id]);
    expect(rows).toEqual([{ name: 'Wild Swan' }]);
  });

  it('says which beer is wrong', async () => {
    const bad = (items: unknown[]) => rpc(pool, user(jamie), 'save_beer_list', { p: festival({ items }) });
    await expect(bad([{ name: 'Fine', brewery: 'OK' }, { name: 'No brewery', brewery: '  ' }])).rejects.toThrow(
      'Beer 2: needs a name and a brewery',
    );
    await expect(bad([{ name: 'Strong', brewery: 'X', abv: 99 }])).rejects.toThrow('Beer 1: ABV must be between 0 and 70');
    await expect(bad([{ name: 'Words', brewery: 'X', abv: 'five' }])).rejects.toThrow('Beer 1: ABV must be a number');
    await expect(bad(['Jaipur'])).rejects.toThrow('Beer 1: not a beer');
    await expect(bad([{ name: 'x'.repeat(121), brewery: 'X' }])).rejects.toThrow('Beer 1: name or brewery too long');
    await expect(bad([])).rejects.toThrow('A list needs at least one beer');
    await expect(
      rpc(pool, user(jamie), 'save_beer_list', { p: festival({ name: '   ' }) }),
    ).rejects.toThrow('A list needs a name');
    const tooMany = Array.from({ length: 1001 }, (_, i) => ({ name: `Beer ${i}`, brewery: 'X' }));
    await expect(bad(tooMany)).rejects.toThrow('up to 1,000 beers');
  });

  it('changes nothing when a save fails half way', async () => {
    const p = festival();
    await rpc(pool, user(jamie), 'save_beer_list', { p });
    await expect(
      rpc(pool, user(jamie), 'save_beer_list', { p: { ...p, name: 'Renamed', items: [{ name: 'A', brewery: 'B' }, { name: 'C', brewery: '' }] } }),
    ).rejects.toThrow('Beer 2');
    const { rows } = await pool.query('select l.name, l.item_count, (select count(*)::int from public.beer_list_items i where i.list_id = l.id) items from public.beer_lists l where l.id = $1', [p.id]);
    expect(rows).toEqual([{ name: 'Leeds Beer Festival', item_count: 3, items: 3 }]);
  });

  it('never touches the beers, so lists can’t change the count', async () => {
    const before = (await pool.query('select count(*)::int n from public.beers')).rows[0].n;
    await rpc(pool, user(jamie), 'save_beer_list', { p: festival() });
    expect((await pool.query('select count(*)::int n from public.beers')).rows[0].n).toBe(before);
  });
});

describe('get_lists and delete_beer_list', () => {
  it('returns every list once, then only changes, deletions included', async () => {
    const full = await rpc(pool, user(sam), 'get_lists');
    expect(full.full).toBe(true);
    const since = full.server_time; // as the app does: changes from the last answer on
    const p = festival({ name: 'Bottle shop' });
    await rpc(pool, user(jamie), 'save_beer_list', { p });

    const changed = await rpc(pool, user(sam), 'get_lists', { p_since: since });
    expect(changed.full).toBe(false);
    expect(changed.lists.map((l: { name: string }) => l.name)).toEqual(['Bottle shop']);
    expect(changed.lists[0].items).toHaveLength(3);

    expect(await rpc(pool, user(sam), 'delete_beer_list', { p_id: p.id })).toEqual({ id: p.id, deleted: true });
    const afterDelete = await rpc(pool, user(jamie), 'get_lists', { p_since: since });
    expect(afterDelete.lists).toEqual([expect.objectContaining({ id: p.id, items: [], item_count: 0, deleted_at: expect.any(String) })]);
    const fullAgain = await rpc(pool, user(jamie), 'get_lists');
    expect(fullAgain.lists.map((l: { id: string }) => l.id)).not.toContain(p.id);
    expect((await pool.query('select count(*)::int n from public.beer_list_items where list_id = $1', [p.id])).rows[0].n).toBe(0);
  });

  it('won’t bring a deleted list back, or delete one twice', async () => {
    const p = festival();
    await rpc(pool, user(jamie), 'save_beer_list', { p });
    await rpc(pool, user(jamie), 'delete_beer_list', { p_id: p.id });
    await expect(rpc(pool, user(jamie), 'save_beer_list', { p })).rejects.toThrow('That list was deleted');
    await expect(rpc(pool, user(jamie), 'delete_beer_list', { p_id: p.id })).rejects.toThrow('That list does not exist');
  });
});
