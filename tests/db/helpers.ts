// Spins up a throwaway database on a local Postgres, loads the Supabase
// stand-in (supabase/tests/local_stub.sql) and every migration, and gives
// helpers to act as anon / a signed-in user — exactly how PostgREST runs
// requests (SET LOCAL ROLE + request.jwt.claims).
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ADMIN_URL = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres';

export const migrationFiles = (): string[] =>
  readdirSync(join(root, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort();

export function migrationSql(only?: string[]): string[] {
  const dir = join(root, 'supabase', 'migrations');
  return migrationFiles()
    .filter((f) => !only || only.includes(f))
    .map((f) => readFileSync(join(dir, f), 'utf8'));
}

// The migration starts the challenge on 1 January 2027. Test databases start it a
// month from today instead, so the practice run (and rules that can still change)
// is what the tests see, whatever the date they run on.
export const START_IN_A_MONTH = `update public.settings
  set starts_at = date_trunc('day', now()) + interval '30 days', ends_at = date_trunc('day', now()) + interval '30 days 1 year'`;

/** `migrations`: all of them (true), none (false), or just the files named. */
export async function createTestDb({ migrations = true as boolean | string[] } = {}): Promise<{
  pool: pg.Pool;
  drop: () => Promise<void>;
  url: string;
}> {
  const name = `beer_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();

  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  const setup = new pg.Client({ connectionString: url });
  await setup.connect();
  await setup.query(readFileSync(join(root, 'supabase', 'tests', 'local_stub.sql'), 'utf8'));
  if (migrations) {
    for (const sql of migrationSql(migrations === true ? undefined : migrations)) await setup.query(sql);
    await setup.query(START_IN_A_MONTH);
  }
  await setup.end();

  const pool = new pg.Pool({ connectionString: url, max: 4 });
  return {
    pool,
    url,
    drop: async () => {
      await pool.end();
      const c = new pg.Client({ connectionString: ADMIN_URL });
      await c.connect();
      await c.query(`drop database if exists ${name} with (force)`);
      await c.end();
    },
  };
}

export type Who = { role: 'anon' } | { role: 'authenticated'; sub: string };

/** Run one statement as an API caller, inside its own transaction. */
export async function as<T = any>(pool: pg.Pool, who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const claims = who.role === 'anon' ? { role: 'anon' } : { role: 'authenticated', sub: who.sub, aud: 'authenticated' };
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await c.query(`set local role ${who.role}`);
    const res = await c.query(sql, params);
    await c.query('commit');
    return res.rows as T[];
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

/** Call an API function the way supabase.rpc() does. */
export async function rpc<T = any>(pool: pg.Pool, who: Who, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const names = Object.keys(args);
  const call = `public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
  const values = names.map((n) => {
    const v = args[n];
    return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
  });
  const rows = await as<{ r: T }>(pool, who, `select ${call} as r`, values);
  return rows[0].r;
}

/** Simulates the auth server creating a user (it runs as an admin role). */
export async function signUp(pool: pg.Pool, email: string, meta: Record<string, unknown>): Promise<string> {
  const { rows } = await pool.query(
    `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
    [email, JSON.stringify(meta)],
  );
  return rows[0].id as string;
}

export const user = (sub: string): Who => ({ role: 'authenticated', sub });
export const anon: Who = { role: 'anon' };
