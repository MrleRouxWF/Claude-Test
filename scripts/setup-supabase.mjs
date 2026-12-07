#!/usr/bin/env node
// Sets up the Supabase backend for Beer 1000 through Supabase's Management
// API, so nobody has to paste SQL into a dashboard. It is safe to run again:
// each step checks what is already there.
//
//   1. applies supabase/migrations/*.sql that haven't been applied yet
//      (recorded in private.schema_migrations)
//   2. switches off email confirmation (sign-ups are gated by the invite
//      code instead) and sets an 8-character minimum password
//   3. sets the invite code: generated unless you give one, kept on later
//      runs, printed here and never written to a file
//   4. writes the project URL and its public key to public/app-config.json
//
// Usage (see README.md, "Setting up the backend"):
//   SUPABASE_ACCESS_TOKEN=sbp_… node scripts/setup-supabase.mjs --project-ref <ref>
//
// Options:
//   --project-ref <ref>   the 20-letter id in the project's dashboard address;
//                         optional when your account has just one project
//   --invite-code <code>  use this invite code
//   --new-invite-code     replace the current invite code with a new one
//   --site-url <url>      where the app is hosted, e.g. https://beer-1000.pages.dev
//   --config-out <path>   write the app config somewhere else (for tests)
//   --dry-run             report what would change; change nothing
import { randomInt } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = (process.env.SUPABASE_API_URL ?? 'https://api.supabase.com/v1').replace(/\/$/, '');

const { values: opt } = parseArgs({
  options: {
    'project-ref': { type: 'string' },
    'invite-code': { type: 'string' },
    'new-invite-code': { type: 'boolean', default: false },
    'site-url': { type: 'string' },
    'config-out': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (opt.help) {
  const head = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 30);
  console.log(head.filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}

const dry = opt['dry-run'];
const say = (s = '') => console.log(s);
function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

// In a Claude Code cloud session the network proxy swaps a saved secret into
// requests to api.supabase.com, so a placeholder in the right format is fine.
// (Built at run time so secret scanners don't mistake it for a real token.)
const token = process.env.SUPABASE_ACCESS_TOKEN || `sbp_${'0'.repeat(40)}`;
if (!process.env.SUPABASE_ACCESS_TOKEN) {
  say('SUPABASE_ACCESS_TOKEN is not set: carrying on in case a proxy adds it.');
}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    fail(`Couldn’t reach ${new URL(API).host} (${e.cause?.code ?? e.message}). Check the network allows it.`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (res.status === 401) fail('Supabase refused the access token. Make a new one at https://supabase.com/dashboard/account/tokens');
  if (!res.ok) {
    const detail = typeof data === 'string' ? data : data?.message ?? data?.error ?? JSON.stringify(data);
    const err = new Error(`${method} ${path} → ${res.status}: ${detail}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- project
let ref = opt['project-ref'] ?? process.env.SUPABASE_PROJECT_REF;
if (!ref) {
  const projects = await api('GET', '/projects');
  if (projects.length === 1) {
    ref = projects[0].id ?? projects[0].ref;
    say(`Using your only project, “${projects[0].name}” (${ref}).`);
  } else if (!projects.length) {
    fail('Your account has no projects yet. Create one at https://supabase.com/dashboard (region: London, eu-west-2), then run this again.');
  } else {
    say('Your projects:');
    for (const p of projects) say(`  ${p.id ?? p.ref}  ${p.name}  (${p.region}, ${p.status})`);
    fail('Pick one with --project-ref <ref>.');
  }
}
if (!/^[a-z0-9]{20}$/.test(ref)) fail(`“${ref}” doesn’t look like a project ref (20 lower-case letters and digits).`);

for (let i = 0; ; i++) {
  let project;
  try {
    project = await api('GET', `/projects/${ref}`);
  } catch (e) {
    if (e.status === 404 || e.status === 403) fail(`No project “${ref}” on this account.`);
    throw e;
  }
  if (project.status === 'ACTIVE_HEALTHY') {
    say(`Project: ${project.name} (${ref}, ${project.region})`);
    if (project.region && project.region !== 'eu-west-2') say('  Note: it isn’t in London (eu-west-2); that only makes it a little slower.');
    break;
  }
  if (/INACTIVE|PAUSED/.test(project.status ?? '')) {
    fail('The project is paused (free projects pause after a week with no use). Restore it from its dashboard, then run this again.');
  }
  if (i >= 30) fail(`The project is still “${project.status}” after five minutes. Try again later.`);
  if (i === 0) say(`Waiting for the project to be ready (it is “${project.status}”)…`);
  await sleep(10_000);
}

const sql = (query) => api('POST', `/projects/${ref}/database/query`, { query });

// ---------------------------------------------------------------- 1. schema
say('\n1. Database');
const dir = join(root, 'supabase', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const [state] = await sql(
  `select to_regclass('private.schema_migrations') is not null as has_table, to_regclass('public.logs') is not null as has_logs`,
);
if (!state.has_table && !dry) {
  await sql(`create schema if not exists private;
revoke all on schema private from public;
create table if not exists private.schema_migrations (name text primary key, applied_at timestamptz not null default now());`);
}
let applied = state.has_table ? (await sql('select name from private.schema_migrations order by name')).map((r) => r.name) : [];
if (!applied.length && state.has_logs) {
  // set up by hand in the SQL editor before this script existed
  say('  The tables already exist, so the first migration was run by hand: recording it.');
  if (!dry) await sql(`insert into private.schema_migrations (name) values (${lit(files[0])}) on conflict do nothing`);
  applied = [files[0]];
}
const pending = files.filter((f) => !applied.includes(f));
if (!pending.length) say('  Up to date.');
for (const f of pending) {
  say(`  ${dry ? 'Would apply' : 'Applying'} ${f}`);
  if (dry) continue;
  // one request = one transaction: a failing migration leaves nothing behind
  await sql(`${readFileSync(join(dir, f), 'utf8')}\n;\ninsert into private.schema_migrations (name) values (${lit(f)});`);
}

// ---------------------------------------------------------------- 2. auth
say('\n2. Sign-in settings');
const auth = { external_email_enabled: true, disable_signup: false, mailer_autoconfirm: true, password_min_length: 8 };
if (opt['site-url']) {
  const url = opt['site-url'].replace(/\/$/, '');
  if (!/^https:\/\/[^/]+/.test(url)) fail('--site-url must be an https:// address.');
  Object.assign(auth, { site_url: url, uri_allow_list: url });
}
if (dry) say(`  Would set: ${JSON.stringify(auth)}`);
else {
  await api('PATCH', `/projects/${ref}/config/auth`, auth);
  say('  Email sign-in on, no confirmation email (the invite code keeps strangers out), passwords of 8+ characters.');
}

// ---------------------------------------------------------------- 3. invite code
say('\n3. Invite code');
const WORDS = (
  'amber barrel bitter brew cask cellar copper draught foam golden grain hazy hop keg lager malt mild oak pale ' +
  'pint porter stout wheat yeast cider saison session crisp toasty smoky citrus pine tropical biscuit caramel ' +
  'otter badger heron fox owl hare robin wren kestrel stoat beaver puffin magpie raven swift curlew pike trout ' +
  'harbour meadow orchard river moor valley canal bridge lantern anchor compass kettle chimney hearth garden ' +
  'thistle bramble clover acorn willow hazel rowan maple cedar birch juniper nettle heather fern moss pebble ' +
  'thunder drizzle frost breeze dawn dusk ember spark velvet marble ribbon button rocket comet planet saturn'
).split(' ');
const makeCode = () => `${Array.from({ length: 4 }, () => WORDS[randomInt(WORDS.length)]).join('-')}-${randomInt(10, 100)}`;

const haveConfig = !dry || state.has_logs;
const current = haveConfig ? (await sql(`select value from private.app_config where key = 'invite_code'`))[0]?.value ?? null : null;
let code = current;
if (opt['invite-code']) {
  code = opt['invite-code'].trim();
  if (code.length < 8) fail('Pick an invite code of at least 8 characters.');
} else if (!current || opt['new-invite-code']) {
  code = makeCode();
}
if (code !== current) {
  if (!dry) {
    await sql(`insert into private.app_config (key, value) values ('invite_code', ${lit(code)})
on conflict (key) do update set value = excluded.value`);
  }
  say(`  ${dry ? 'Would set' : 'Set'} to: ${code}`);
} else {
  say(`  Unchanged: ${code}   (--new-invite-code makes a new one)`);
}
say('  Send it to your mates privately. Don’t commit it anywhere.');

// ---------------------------------------------------------------- 4. app config
say('\n4. App config');
// reveal=false: we only want the public key, so don't fetch secret ones
const keys = await api('GET', `/projects/${ref}/api-keys?reveal=false`).catch((e) => {
  if (e.status === 400) return api('GET', `/projects/${ref}/api-keys`);
  throw e;
});
// Only the publishable key (sb_publishable_…). It is meant to be public: the
// database rules decide what it can do. No fallback to the legacy anon key:
// Supabase stops accepting legacy keys at the end of 2026.
const pick = keys.find((k) => k.type === 'publishable' && k.api_key && !k.disabled);
if (!pick) {
  fail('The project has no publishable key. In its dashboard, open Project Settings → API Keys and create one, then run this again.');
}
if (/[·•*]|\.\.\./.test(pick.api_key)) fail('Supabase returned a masked key. Copy the publishable key from the dashboard into public/app-config.json instead.');
const config = { supabaseUrl: `https://${ref}.supabase.co`, supabaseAnonKey: pick.api_key };
const out = resolve(opt['config-out'] ?? join(root, 'public', 'app-config.json'));
if (dry) say(`  Would write ${relative(process.cwd(), out)}: ${config.supabaseUrl} with the publishable key`);
else {
  writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`);
  say(`  Wrote ${relative(process.cwd(), out)} (${config.supabaseUrl}, publishable key).`);
}

// ---------------------------------------------------------------- check
if (!dry) {
  const [check] = await sql(`select public.check_invite(${lit(code)}) as result, (select count(*) from public.profiles)::int as members`);
  const result = typeof check.result === 'string' ? JSON.parse(check.result) : check.result;
  say(`\nCheck: invite code ${result.ok ? 'works' : `doesn’t work yet (${result.reason})`}; ${check.members} member(s) so far.`);
}
say(dry ? '\nDry run: nothing was changed.' : '\nDone. Next: commit public/app-config.json and deploy (see README.md).');
