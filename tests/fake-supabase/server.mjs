// TEST ONLY: a small stand-in for the three Supabase services the app uses
// (auth, PostgREST RPC, storage), running the real migrations on a local
// Postgres. Requests run exactly as PostgREST runs them: in a transaction,
// as the anon/authenticated role, with request.jwt.claims set, so every
// security rule in the migrations is exercised. Nothing here is secure.
//
//   node tests/fake-supabase/server.mjs        (port 54321, prints the invite code)
//
// Env: TEST_DATABASE_URL (admin connection), FAKE_SUPABASE_PORT, TOKEN_TTL_S.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SECRET = randomBytes(32);

const b64u = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');

async function createDb(adminUrl) {
  const name = `beer_fake_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = adminUrl.replace(/\/[^/]*$/, `/${name}`);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query(readFileSync(join(root, 'supabase', 'tests', 'local_stub.sql'), 'utf8'));
  const dir = join(root, 'supabase', 'migrations');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) await c.query(readFileSync(join(dir, f), 'utf8'));
  // The migration starts the challenge on 1 January 2027; here it starts a month
  // from today, so the practice run is what the e2e run (and `npm run dev`) sees
  // whatever the date.
  await c.query(`update public.settings
    set starts_at = date_trunc('day', now()) + interval '30 days', ends_at = date_trunc('day', now()) + interval '30 days 1 year'`);
  await c.end();
  return {
    url,
    drop: async () => {
      const a = new pg.Client({ connectionString: adminUrl });
      await a.connect();
      await a.query(`drop database if exists ${name} with (force)`);
      await a.end();
    },
  };
}

// PostgREST's mapping from SQLSTATE to HTTP status (the parts that matter here)
function httpStatus(code, isAnon) {
  if (code === '42501') return isAnon ? 401 : 403;
  if (code === '23505' || code === '23503') return 409;
  if (code === '42883' || code === '42P01') return 404;
  if (code === '57014') return 504;
  if (code === '08006' || code === '08001' || code === '57P01') return 503;
  return 400;
}

export async function startFakeSupabase({
  port = Number(process.env.FAKE_SUPABASE_PORT ?? 54321),
  adminUrl = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:54329/postgres',
  inviteCode = 'pint-of-best',
  tokenTtl = Number(process.env.TOKEN_TTL_S ?? 3600),
} = {}) {
  const db = await createDb(adminUrl);
  const pool = new pg.Pool({ connectionString: db.url, max: 6 });
  await pool.query(
    `insert into private.app_config (key, value) values ('invite_code', $1)
     on conflict (key) do update set value = excluded.value`,
    [inviteCode],
  );

  const passwords = new Map(); // user id → sha256(password)
  const accessTokens = new Map(); // token → { userId, exp }
  const refreshTokens = new Map(); // token → userId
  const files = new Map(); // 'photos/<path>' → { body, type }
  const stats = { rpc: {}, uploads: 0, signed: 0, downloads: 0 };
  const control = { offline: false, delayMs: 0, failNext: 0 };

  async function as(claims, fn) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
      await c.query(`set local role ${claims.role === 'authenticated' ? 'authenticated' : 'anon'}`);
      const r = await fn(c);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  async function userJson(id) {
    const { rows } = await pool.query(
      `select id, aud, role, email, raw_user_meta_data, raw_app_meta_data, created_at, updated_at, email_confirmed_at from auth.users where id = $1`,
      [id],
    );
    const u = rows[0];
    if (!u) return null;
    return {
      id: u.id,
      aud: u.aud,
      role: u.role,
      email: u.email,
      email_confirmed_at: u.email_confirmed_at,
      app_metadata: { provider: 'email', providers: ['email'], ...u.raw_app_meta_data },
      user_metadata: u.raw_user_meta_data,
      identities: [],
      created_at: u.created_at,
      updated_at: u.updated_at,
    };
  }

  async function session(userId) {
    const now = Math.floor(Date.now() / 1000);
    const exp = now + tokenTtl;
    const user = await userJson(userId);
    const payload = { sub: userId, role: 'authenticated', aud: 'authenticated', email: user.email, iat: now, exp, session_id: randomUUID() };
    const access = `${b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64u(JSON.stringify(payload))}.${b64u(randomBytes(16))}`;
    const refresh = b64u(randomBytes(18));
    accessTokens.set(access, { userId, exp });
    refreshTokens.set(refresh, userId);
    return { access_token: access, token_type: 'bearer', expires_in: tokenTtl, expires_at: exp, refresh_token: refresh, user };
  }

  function caller(req) {
    const h = req.headers.authorization ?? '';
    const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
    const t = accessTokens.get(tok);
    if (t && t.exp > Date.now() / 1000) return { role: 'authenticated', sub: t.userId, aud: 'authenticated' };
    if (t) return { expired: true };
    return { role: 'anon' };
  }

  const signPath = (path, exp) => {
    const body = b64u(JSON.stringify({ url: path, exp }));
    return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`;
  };
  const checkSig = (token) => {
    const [body, sig] = String(token ?? '').split('.');
    if (!body || createHmac('sha256', SECRET).update(body).digest('base64url') !== sig) return null;
    const v = JSON.parse(Buffer.from(body, 'base64url').toString());
    return v.exp > Date.now() / 1000 ? v.url : null;
  };

  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
    'access-control-allow-headers':
      'authorization, apikey, content-type, x-client-info, x-upsert, prefer, accept-profile, content-profile, x-supabase-api-version, cache-control, range, accept, x-retry-count',
    'access-control-expose-headers': 'content-range, x-supabase-api-version',
    'access-control-max-age': '600',
  };

  function send(res, status, body, headers = {}) {
    if (body === undefined || status === 204) {
      res.writeHead(status, { ...cors, ...headers });
      res.end();
      return;
    }
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    res.writeHead(status, {
      ...cors,
      'content-type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json',
      'content-length': buf.length,
      ...headers,
    });
    res.end(buf);
  }

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });

  const authError = (res, status, msg, code) => send(res, status, { code: status, error_code: code, msg });

  async function handle(req, res) {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const path = url.pathname;
    if (req.method === 'OPTIONS') return send(res, 204);
    if (path === '/__control') {
      // test hooks: simulate no signal, slow network or one-off server errors
      const body = req.method === 'POST' ? JSON.parse((await readBody(req)).toString() || '{}') : {};
      Object.assign(control, body);
      return send(res, 200, { control, stats });
    }
    if (control.offline) {
      req.socket.destroy();
      return;
    }
    if (control.delayMs) await new Promise((r) => setTimeout(r, control.delayMs));
    if (control.failNext > 0 && !path.startsWith('/auth/')) {
      control.failNext--;
      return send(res, 503, { message: 'Service Unavailable (simulated)' });
    }

    // ------------------------------------------------------------- auth
    if (path === '/auth/v1/signup' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString());
      const email = String(b.email ?? '').trim().toLowerCase();
      if (!email.includes('@')) return authError(res, 400, 'Unable to validate email address: invalid format', 'validation_failed');
      if (String(b.password ?? '').length < 6) return authError(res, 422, 'Password should be at least 6 characters.', 'weak_password');
      const exists = await pool.query('select 1 from auth.users where email = $1', [email]);
      if (exists.rowCount) return authError(res, 422, 'User already registered', 'user_already_exists');
      let id;
      try {
        const r = await pool.query(
          `insert into auth.users (email, encrypted_password, email_confirmed_at, raw_user_meta_data)
           values ($1, $2, now(), $3) returning id`,
          [email, 'x', JSON.stringify(b.data ?? {})],
        );
        id = r.rows[0].id;
      } catch (e) {
        // GoTrue hides the trigger's message behind this one
        return authError(res, 500, 'Database error saving new user', 'unexpected_failure');
      }
      passwords.set(id, sha(String(b.password)));
      return send(res, 200, await session(id));
    }
    if (path === '/auth/v1/token' && req.method === 'POST') {
      const b = JSON.parse((await readBody(req)).toString());
      const grant = url.searchParams.get('grant_type');
      if (grant === 'password') {
        const { rows } = await pool.query('select id from auth.users where email = $1', [String(b.email ?? '').trim().toLowerCase()]);
        const id = rows[0]?.id;
        if (!id || passwords.get(id) !== sha(String(b.password ?? ''))) return authError(res, 400, 'Invalid login credentials', 'invalid_credentials');
        return send(res, 200, await session(id));
      }
      if (grant === 'refresh_token') {
        const id = refreshTokens.get(b.refresh_token);
        if (!id) return authError(res, 400, 'Invalid Refresh Token: Refresh Token Not Found', 'refresh_token_not_found');
        refreshTokens.delete(b.refresh_token);
        return send(res, 200, await session(id));
      }
      return authError(res, 400, 'Unsupported grant type', 'validation_failed');
    }
    if (path === '/auth/v1/user') {
      const who = caller(req);
      if (who.role !== 'authenticated') return authError(res, 401, 'invalid JWT: token is expired', 'bad_jwt');
      if (req.method === 'PUT') {
        const b = JSON.parse((await readBody(req)).toString());
        if (b.password) passwords.set(who.sub, sha(String(b.password)));
        if (b.data) await pool.query('update auth.users set raw_user_meta_data = raw_user_meta_data || $2 where id = $1', [who.sub, JSON.stringify(b.data)]);
      }
      return send(res, 200, await userJson(who.sub));
    }
    if (path === '/auth/v1/logout' && req.method === 'POST') {
      const tok = (req.headers.authorization ?? '').replace(/^Bearer /, '');
      accessTokens.delete(tok);
      return send(res, 204);
    }

    // ------------------------------------------------------------- rpc
    const rpc = path.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpc && req.method === 'POST') {
      const who = caller(req);
      if (who.expired) return send(res, 401, { code: 'PGRST303', message: 'JWT expired', details: null, hint: null });
      const fn = rpc[1];
      const args = JSON.parse((await readBody(req)).toString() || '{}');
      const names = Object.keys(args);
      const values = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
      stats.rpc[fn] = (stats.rpc[fn] ?? 0) + 1;
      try {
        const rows = await as(who, (c) =>
          c.query(`select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`, values),
        );
        return send(res, 200, rows.rows[0].r);
      } catch (e) {
        return send(res, httpStatus(e.code, who.role === 'anon'), { code: e.code, message: e.message, details: null, hint: null });
      }
    }

    // ------------------------------------------------------------- storage
    const obj = path.match(/^\/storage\/v1\/object\/(photos)\/(.+)$/);
    if (obj && (req.method === 'POST' || req.method === 'PUT')) {
      const who = caller(req);
      if (who.role !== 'authenticated') return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'Invalid JWT' });
      const name = decodeURIComponent(obj[2]);
      const raw = await readBody(req);
      let body = raw;
      let type = req.headers['content-type'] ?? 'application/octet-stream';
      if (type.startsWith('multipart/form-data')) {
        const form = await new Response(raw, { headers: { 'content-type': type } }).formData();
        const file = [...form.values()].find((v) => typeof v !== 'string');
        if (!file) return send(res, 400, { statusCode: '400', error: 'Bad Request', message: 'No file' });
        body = Buffer.from(await file.arrayBuffer());
        type = file.type || 'application/octet-stream';
      }
      if (body.length > 5 * 1024 * 1024) return send(res, 413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' });
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return send(res, 400, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` });
      const upsert = req.headers['x-upsert'] === 'true' || req.method === 'PUT';
      try {
        await as(who, (c) =>
          c.query(
            `insert into storage.objects (bucket_id, name, owner, owner_id, metadata)
             values ('photos', $1, auth.uid(), auth.uid()::text, $2)
             ${upsert ? 'on conflict (bucket_id, name) do update set updated_at = now(), metadata = excluded.metadata' : ''}`,
            [name, JSON.stringify({ size: body.length, mimetype: type })],
          ),
        );
      } catch (e) {
        if (e.code === '23505') return send(res, 409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
        return send(res, 403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' });
      }
      files.set(`photos/${name}`, { body, type });
      stats.uploads++;
      return send(res, 200, { Id: randomUUID(), Key: `photos/${name}` });
    }

    if (path === '/storage/v1/object/sign/photos' && req.method === 'POST') {
      const who = caller(req);
      const b = JSON.parse((await readBody(req)).toString());
      if (who.role !== 'authenticated') return send(res, 400, { statusCode: '403', error: 'Unauthorized', message: 'Invalid JWT' });
      const visible = await as(who, (c) => c.query(`select name from storage.objects where bucket_id = 'photos' and name = any($1)`, [b.paths]));
      const ok = new Set(visible.rows.map((r) => r.name));
      const exp = Math.floor(Date.now() / 1000) + Number(b.expiresIn ?? 60);
      stats.signed += ok.size;
      return send(
        res,
        200,
        b.paths.map((p) =>
          ok.has(p)
            ? { path: p, signedURL: `/object/sign/photos/${p}?token=${signPath(`photos/${p}`, exp)}`, error: null }
            : { path: p, signedURL: null, error: 'Either the object does not exist or you do not have access to it' },
        ),
      );
    }

    const signed = path.match(/^\/storage\/v1\/object\/sign\/(photos\/.+)$/);
    if (signed && (req.method === 'GET' || req.method === 'HEAD')) {
      const name = decodeURIComponent(signed[1]);
      if (checkSig(url.searchParams.get('token')) !== name) return send(res, 400, { statusCode: '400', error: 'InvalidSignature', message: 'Invalid signature' });
      const f = files.get(name);
      if (!f) return send(res, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
      stats.downloads++;
      res.writeHead(200, { ...cors, 'content-type': f.type, 'content-length': f.body.length, 'cache-control': 'max-age=31536000' });
      return res.end(req.method === 'HEAD' ? undefined : f.body);
    }

    return send(res, 404, { message: `No route for ${req.method} ${path}` });
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, { message: String(e?.message ?? e) });
    });
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));

  return {
    url: `http://127.0.0.1:${port}`,
    anonKey: 'fake-anon-key',
    inviteCode,
    pool,
    control,
    stats,
    files,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      await pool.end();
      await db.drop();
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const fake = await startFakeSupabase();
  // `npm run dev` reads this file first, so the app talks to the fake backend
  const localConfig = join(root, 'public', 'app-config.local.json');
  writeFileSync(localConfig, `${JSON.stringify({ supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey }, null, 2)}\n`);
  console.log(`Fake Supabase on ${fake.url}  invite code: ${fake.inviteCode}`);
  console.log('Wrote public/app-config.local.json for `npm run dev`; it is removed when this stops (Ctrl+C).');
  const stop = async () => {
    rmSync(localConfig, { force: true });
    await fake.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
