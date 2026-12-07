// Runs scripts/setup-supabase.mjs against a stand-in for Supabase's
// Management API, backed by a local Postgres with the Supabase stub, so the
// real migration, the invite code and the app config are all exercised.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createTestDb, migrationFiles } from './helpers';

const REF = 'abcdefghijklmnopqrst';
const TOKEN = 'sbp_test_token';
const script = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts', 'setup-supabase.mjs');

interface Mock {
  url: string;
  authPatches: Array<Record<string, unknown>>;
  close: () => Promise<void>;
}

const KEYS = [
  { name: 'anon', api_key: 'eyJhbGciOiJIUzI1NiJ9.anon.sig', type: 'legacy' },
  { name: 'default', api_key: 'sb_publishable_test123', type: 'publishable' },
];

async function mockApi(pool: pg.Pool, keys: Array<Record<string, unknown>> = KEYS): Promise<Mock> {
  const authPatches: Mock['authPatches'] = [];
  const server: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: 'Unauthorized' });
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const path = new URL(req.url!, 'http://x').pathname;
    const project = { id: REF, ref: REF, name: 'beer-1000', region: 'eu-west-2', status: 'ACTIVE_HEALTHY' };

    if (req.method === 'GET' && path === '/v1/projects') return send(200, [project]);
    if (!path.startsWith(`/v1/projects/${REF}`)) return send(404, { message: 'Not found' });
    const rest = path.slice(`/v1/projects/${REF}`.length);
    if (req.method === 'GET' && rest === '') return send(200, project);
    if (req.method === 'POST' && rest === '/database/query') {
      const client = await pool.connect();
      try {
        const result = await client.query(body.query); // simple protocol: one implicit transaction
        const last = Array.isArray(result) ? result[result.length - 1] : result;
        return send(201, last.rows ?? []);
      } catch (e) {
        return send(400, { message: (e as Error).message });
      } finally {
        client.release();
      }
    }
    if (req.method === 'PATCH' && rest === '/config/auth') {
      authPatches.push(body);
      return send(200, body);
    }
    if (req.method === 'GET' && rest === '/api-keys') return send(200, keys);
    return send(404, { message: 'Not found' });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/v1`, authPatches, close: () => new Promise((r) => server.close(() => r())) };
}

function run(api: string, args: string[], token = TOKEN): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [script, ...args],
      { env: { ...process.env, SUPABASE_API_URL: api, SUPABASE_ACCESS_TOKEN: token } },
      (err, stdout, stderr) => resolve({ code: err ? ((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
    );
  });
}

const one = async <T = Record<string, unknown>>(pool: pg.Pool, sql: string) => (await pool.query(sql)).rows[0] as T;
const inviteCode = async (pool: pg.Pool) =>
  (await one<{ value: string }>(pool, `select value from private.app_config where key = 'invite_code'`))?.value;

describe('setup script on a new project', () => {
  let pool: pg.Pool;
  let drop: () => Promise<void>;
  let api: Mock;
  const dir = mkdtempSync(join(tmpdir(), 'beer-setup-'));
  const config = join(dir, 'app-config.json');

  beforeAll(async () => {
    ({ pool, drop } = await createTestDb({ migrations: false }));
    api = await mockApi(pool);
  });
  afterAll(async () => {
    await api?.close();
    await drop?.();
  });

  it('refuses a bad token without changing anything', async () => {
    const r = await run(api.url, ['--project-ref', REF], 'sbp_wrong');
    expect(r.code).toBe(1);
    expect(r.out).toContain('refused the access token');
  });

  it('changes nothing on a dry run', async () => {
    const r = await run(api.url, ['--project-ref', REF, '--config-out', config, '--dry-run']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Would apply 0001_init.sql');
    expect((await one(pool, `select to_regclass('public.logs') as t`)).t).toBeNull();
    expect(existsSync(config)).toBe(false);
    expect(api.authPatches).toHaveLength(0);
  });

  it('sets everything up', async () => {
    const r = await run(api.url, ['--config-out', config, '--site-url', 'https://beer.example.org/']);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Using your only project');
    for (const f of migrationFiles()) expect(r.out).toContain(`Applying ${f}`);
    expect(r.out).toContain('Check: invite code works; 0 member(s) so far.');

    expect((await one(pool, `select count(*)::int as n from private.schema_migrations`)).n).toBe(migrationFiles().length);
    expect((await one(pool, `select max_members from public.settings`)).max_members).toBe(3);

    const code = await inviteCode(pool);
    expect(code).toMatch(/^[a-z]+(-[a-z]+){3}-\d{2}$/);
    expect(r.out).toContain(code);

    expect(api.authPatches[0]).toMatchObject({ mailer_autoconfirm: true, password_min_length: 8, site_url: 'https://beer.example.org' });
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({
      supabaseUrl: `https://${REF}.supabase.co`,
      supabaseAnonKey: 'sb_publishable_test123',
    });
  });

  it('can run again safely, keeping the invite code', async () => {
    const before = await inviteCode(pool);
    const r = await run(api.url, ['--project-ref', REF, '--config-out', config]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('Up to date.');
    expect(r.out).toContain(`Unchanged: ${before}`);
    expect(await inviteCode(pool)).toBe(before);
  });

  it('makes a new invite code when asked', async () => {
    const before = await inviteCode(pool);
    const r = await run(api.url, ['--project-ref', REF, '--config-out', config, '--new-invite-code']);
    expect(r.code, r.out).toBe(0);
    expect(await inviteCode(pool)).not.toBe(before);
    const chosen = await run(api.url, ['--project-ref', REF, '--config-out', config, '--invite-code', 'pint-of-best-please']);
    expect(chosen.code, chosen.out).toBe(0);
    expect(await inviteCode(pool)).toBe('pint-of-best-please');
  });
});

describe('setup script on a project set up by hand', () => {
  let pool: pg.Pool;
  let drop: () => Promise<void>;
  let api: Mock;

  beforeAll(async () => {
    // the first migration pasted into the SQL editor, as the README once said to
    ({ pool, drop } = await createTestDb({ migrations: ['0001_init.sql'] }));
    api = await mockApi(pool);
  });
  afterAll(async () => {
    await api?.close();
    await drop?.();
  });

  it('records the first migration instead of running it twice, then applies the rest', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'beer-setup-'));
    const r = await run(api.url, ['--project-ref', REF, '--config-out', join(dir, 'c.json')]);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('run by hand: recording it');
    expect(r.out).not.toContain('Applying 0001_init.sql');
    for (const f of migrationFiles().slice(1)) expect(r.out).toContain(`Applying ${f}`);
    const rows = (await pool.query(`select name from private.schema_migrations order by name`)).rows;
    expect(rows.map((x) => x.name)).toEqual(migrationFiles());
    const again = await run(api.url, ['--project-ref', REF, '--config-out', join(dir, 'c.json')]);
    expect(again.out).toContain('Up to date.');
  });

  it('won’t write a legacy anon key or a disabled publishable key', async () => {
    // Supabase stops accepting legacy keys at the end of 2026
    const legacy = await mockApi(pool, [KEYS[0], { ...KEYS[1], disabled: true }]);
    try {
      const dir = mkdtempSync(join(tmpdir(), 'beer-setup-'));
      const r = await run(legacy.url, ['--project-ref', REF, '--config-out', join(dir, 'c.json')]);
      expect(r.code).toBe(1);
      expect(r.out).toContain('no publishable key');
      expect(existsSync(join(dir, 'c.json'))).toBe(false);
    } finally {
      await legacy.close();
    }
  });
});
