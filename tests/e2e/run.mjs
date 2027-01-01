// End-to-end: the built app in a phone-sized Chromium, against the fake
// Supabase (real migrations on local Postgres). Covers joining, logging with
// a photo and pub detection, a second person, logging offline, editing,
// merging duplicates, the rules, the member cap, the stats screens, the
// backup map service, beer lists (paste, browse, log from, share), the starter
// lists, finding beers on Open Food Facts (barcode and search), places shared
// with the group, logging a beer from earlier (places found by postcode or
// name, no position kept), and the map screen (stars over stand-in street tiles).
//
//   npm run build && node tests/e2e/run.mjs [--shots]
//
// --shots also seeds a month of data and saves screenshots to tests/e2e/shots.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { startFakeSupabase } from '../fake-supabase/server.mjs';
import { serveDist } from './serve.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHOTS = process.argv.includes('--shots');
const HERE = { latitude: 53.7997, longitude: -1.5492 }; // a street in Leeds

// what the OpenStreetMap server "finds" near HERE
const OSM = {
  elements: [
    { type: 'node', id: 1001, lat: 53.79985, lon: -1.54915, tags: { amenity: 'pub', name: 'The Crown', 'addr:street': 'Briggate', 'addr:city': 'Leeds' } },
    { type: 'node', id: 1002, lat: 53.8007, lon: -1.5492, tags: { amenity: 'bar', name: 'North Bar' } },
    { type: 'way', id: 2001, center: { lat: 53.7993, lon: -1.5486 }, tags: { shop: 'alcohol', name: 'Bottle Shop' } },
    { type: 'node', id: 1003, lat: 53.7999, lon: -1.5501, tags: { amenity: 'restaurant', name: 'Pizza Place' } },
  ],
};
// the same places as the backup map service (Photon) gives them
const PHOTON = {
  type: 'FeatureCollection',
  features: OSM.elements.map((e) => {
    const [key, value] = Object.entries(e.tags).find(([k]) => ['amenity', 'shop'].includes(k));
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [e.lon ?? e.center.lon, e.lat ?? e.center.lat] },
      properties: { osm_type: e.type[0].toUpperCase(), osm_id: e.id, osm_key: key, osm_value: value, name: e.tags.name },
    };
  }),
};
const json = (body) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

// what Open Food Facts "knows": two cans by their barcodes, and what a search finds
const BEER_TAGS = ['en:beverages', 'en:alcoholic-beverages', 'en:beers'];
const OFF_PRODUCTS = {
  5012345678900: {
    product_name: 'Halcyon 500ml',
    brands: 'Thornbridge',
    categories_tags: [...BEER_TAGS, 'en:india-pale-ales'],
    countries_tags: ['en:united-kingdom'],
    nutriments: { alcohol_100g: 7.4 },
  },
  // the group logs this one from the festival list as plain “Jaipur”
  5012345678917: {
    product_name: 'Jaipur IPA 500ml',
    brands: 'Thornbridge',
    categories_tags: [...BEER_TAGS, 'en:india-pale-ales'],
    countries_tags: ['en:united-kingdom'],
    nutriments: { alcohol_100g: 5.9 },
  },
};
const OFF_SEARCH = [
  {
    code: '5060358320044',
    product_name: 'Neck Oil Session IPA 4 x 330ml',
    brands: 'Beavertown',
    categories_tags: BEER_TAGS,
    countries_tags: ['en:united-kingdom'],
    nutriments: { alcohol_100g: 4.3 },
  },
  { code: '5060358320051', product_name: 'NECK OIL SESSION IPA 440ML CAN', brands: 'Beavertown', categories_tags: BEER_TAGS },
  { code: '5060358320099', product_name: 'Neck Oil Chardonnay', brands: 'Somebody', categories_tags: ['en:alcoholic-beverages', 'en:wines'] },
  {
    code: '5060358320082',
    product_name: 'Gamma Ray American Pale Ale',
    brands: 'Beavertown',
    categories_tags: BEER_TAGS,
    countries_tags: ['en:united-kingdom'],
    nutriments: { alcohol_100g: 5.4 },
  },
];
const offRequests = [];
function openFoodFacts(route) {
  const url = new URL(route.request().url());
  offRequests.push(url);
  if (url.pathname === '/cgi/search.pl') {
    if (url.searchParams.get('search_terms') === 'busy') return route.fulfill({ status: 429, body: 'Too Many Requests' });
    return route.fulfill(json({ count: OFF_SEARCH.length, page: 1, products: OFF_SEARCH }));
  }
  const code = url.pathname.match(/^\/api\/v2\/product\/(\d+)\.json$/)?.[1];
  const product = code && OFF_PRODUCTS[code];
  if (product) return route.fulfill(json({ code, status: 1, status_verbose: 'product found', product: { code, ...product } }));
  return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code, status: 0, status_verbose: 'product not found' }) });
}

// barcodes are drawn by ZXing's writer, its wasm from node_modules (it would fetch it from a CDN)
prepareZXingModule({ overrides: { wasmBinary: readFileSync(join(root, 'node_modules', 'zxing-wasm', 'dist', 'writer', 'zxing_writer.wasm')) } });

let failures = 0;
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    console.log(`  ✓ ${name} (${Date.now() - t} ms)`);
  } catch (e) {
    failures++;
    console.log(`  ✗ ${name}\n    ${String(e?.stack ?? e).split('\n').slice(0, 6).join('\n    ')}`);
  }
}

const fake = await startFakeSupabase({ port: 54331 });
const site = await serveDist({ dir: join(root, 'dist'), port: 4174, config: { supabaseUrl: fake.url, supabaseAnonKey: fake.anonKey } });
// a fake camera (a moving test pattern) that needs no permission prompt
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const phone = devices['Pixel 7'];

// Stand-in map tiles (this container can't reach OpenStreetMap's): pale land, a faint
// grid and a road or two, so the stars have streets of a sort under them.
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function png(w, h, rgbAt) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) raw.set(rgbAt(x, y), y * (w * 3 + 1) + 1 + x * 3);
  }
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(td.length + 8);
    out.writeUInt32BE(data.length, 0);
    td.copy(out, 4);
    out.writeUInt32BE(crc32(td), td.length + 4);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const tiles = new Map();
function standInTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tiles.has(key)) {
    const seed = (x * 73856093) ^ (y * 19349663) ^ (z * 83492791);
    const roadY = 40 + (Math.abs(seed) % 170);
    const roadX = 30 + (Math.abs(seed >> 8) % 190);
    tiles.set(
      key,
      png(256, 256, (px, py) =>
        Math.abs(py - roadY) < 4 || Math.abs(px - roadX) < 3 ? [255, 255, 255] : px % 64 === 0 || py % 64 === 0 ? [228, 224, 216] : [242, 239, 233],
      ),
    );
  }
  return tiles.get(key);
}
const tileReferers = [];
async function tileRoute(route) {
  tileReferers.push(route.request().headers().referer ?? '');
  const [z, x, y] = route.request().url().match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number);
  await route.fulfill({ status: 200, contentType: 'image/png', body: standInTile(z, x, y) });
}
const tilesShown = () => [...document.querySelectorAll('.star-map img.leaflet-tile')].filter((t) => t.complete && t.naturalWidth > 0).length;

async function newPhone() {
  const context = await browser.newContext({
    ...phone,
    deviceScaleFactor: SHOTS ? 2 : 1,
    geolocation: { ...HERE, accuracy: 20 },
    permissions: ['geolocation'],
    serviceWorkers: 'block',
    timezoneId: 'Europe/London',
    locale: 'en-GB',
  });
  await context.route(/overpass/, (route) => route.fulfill(json(OSM)));
  await context.route(/photon/, (route) => route.fulfill(json(PHOTON)));
  await context.route(/openfoodfacts\.org/, openFoodFacts);
  await context.route(/tile\.openstreetmap\.org/, tileRoute);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('    [page error]', e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|net::ERR/.test(m.text()) && console.log('    [console]', m.text()));
  return { context, page };
}

let photoSeq = 0;
async function makeJpeg(page, hue = 35) {
  return page.evaluate(async (h) => {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 1600;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 1600);
    grad.addColorStop(0, `hsl(${h} 30% 92%)`);
    grad.addColorStop(0.25, `hsl(${h} 85% 55%)`);
    grad.addColorStop(1, `hsl(${h} 90% 30%)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 1200, 1600);
    g.fillStyle = 'rgba(255,255,255,.9)';
    g.beginPath();
    g.ellipse(600, 380, 420, 120, 0, 0, Math.PI * 2);
    g.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  }, hue);
}

async function photo(page, hue) {
  const bytes = await makeJpeg(page, hue);
  await page
    .locator('input[type=file][capture]:not([data-barcode])')
    .setInputFiles({ name: `beer-${++photoSeq}.jpg`, mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
  await page.getByRole('img', { name: 'Your beer' }).waitFor();
}

/** A 12-megapixel phone photo of a can's barcode: small, a little tilted, on a coloured can. */
async function barcodePhoto(page, code) {
  const written = await writeBarcode(code, { format: code.length === 8 ? 'EAN8' : 'EAN13', scale: 3 });
  assert.ok(written.image, written.error);
  const png = Buffer.from(await written.image.arrayBuffer()).toString('base64');
  const jpeg = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = document.createElement('canvas');
    c.width = 3024;
    c.height = 4032;
    const g = c.getContext('2d');
    g.fillStyle = 'hsl(200 60% 35%)';
    g.fillRect(0, 0, c.width, c.height);
    g.translate(c.width / 2, c.height * 0.6);
    g.rotate(0.06);
    const w = c.width * 0.4;
    const h = (w * img.height) / img.width;
    g.fillStyle = '#fff';
    g.fillRect(-w / 2 - 60, -h / 2 - 60, w + 120, h + 120);
    g.drawImage(img, -w / 2, -h / 2, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return new Promise((r) => {
      const fr = new FileReader();
      fr.onload = () => r(String(fr.result).split(',')[1]);
      fr.readAsDataURL(blob);
    });
  }, png);
  return Buffer.from(jpeg, 'base64');
}

/** Takes a photo with the barcode button: of `code`, or (null) of no barcode at all. */
async function scan(page, code) {
  const buffer = code ? await barcodePhoto(page, code) : Buffer.from(await makeJpeg(page, 10));
  await page.locator('input[data-barcode]').setInputFiles({ name: 'barcode.jpg', mimeType: 'image/jpeg', buffer });
}

// screenshots without the toasts earlier steps left on screen
const QUIET = '.toasts { display: none !important; }';
// full-page shots: the page is a fixed frame that the screen scrolls in, so open it out to the screen's length
const OPEN =
  'html, body, #root { height: auto !important; overflow: visible !important; } main.app { overflow: visible !important; flex: none !important; } .save-bar { position: static !important; }';
const PAGE = `${QUIET} ${OPEN}`;
const WHOLE = `${PAGE} .nav { display: none !important; }`;

function shot(name) {
  const dir = join(root, 'tests', 'e2e', 'shots');
  mkdirSync(dir, { recursive: true });
  return join(dir, name);
}

async function joinGroup(page, name, email) {
  await page.goto(site.url);
  await page.getByRole('button', { name: 'Join the group' }).click();
  await page.getByLabel('Invite code').fill(fake.inviteCode);
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-9');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
}

async function openLog(page) {
  await page.getByRole('link', { name: 'Log a beer' }).click();
  await page.getByRole('heading', { name: 'Log a beer' }).waitFor();
}

async function pickRating(page, n) {
  await page.getByRole('group', { name: 'Rating out of 10' }).getByRole('button', { name: String(n), exact: true }).click();
}

async function addNewBeer(page, { name, brewery, style, abv }) {
  await page.getByLabel('Search beers').fill(name);
  await page.getByRole('button', { name: new RegExp(`Add .${name}. as a new beer`) }).click();
  await page.getByLabel('Brewery').fill(brewery);
  if (style) await page.getByLabel('Style').selectOption(style);
  if (abv) await page.getByLabel('ABV %').fill(String(abv));
}

async function expectToast(page, re) {
  await page.locator('.toast', { hasText: re }).first().waitFor({ timeout: 10_000 });
}

async function q(sql, params = []) {
  return (await fake.pool.query(sql, params)).rows;
}

/** Polls the database until the query returns `expected` (uploads are asynchronous). */
async function eventually(sql, expected, timeout = 15_000) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    last = await q(sql);
    try {
      assert.deepEqual(last, expected);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  assert.deepEqual(last, expected);
}

/** In-app navigation (works offline, unlike page.goto with no service worker). */
async function nav(page, hash) {
  await page.evaluate((h) => (location.hash = h), hash);
}

const noPending = (page) => page.waitForFunction(() => !document.body.innerText.includes('waiting to upload'), null, { timeout: 15_000 });

console.log(`Fake Supabase ${fake.url}, app ${site.url}`);
const A = await newPhone();
const B = await newPhone();

await step('a new member joins with the invite code', async () => {
  await joinGroup(A.page, 'Jamie', 'jamie@example.com');
  await A.page.getByText('Practice run').first().waitFor();
  const rows = await q(`select display_name, colour_slot from public.profiles`);
  assert.deepEqual(rows, [{ display_name: 'Jamie', colour_slot: 1 }]);
});

await step('a wrong invite code is refused before an account is made', async () => {
  const { context, page } = await newPhone();
  await page.goto(site.url);
  await page.getByRole('button', { name: 'Join the group' }).click();
  await page.getByLabel('Invite code').fill('free-beer');
  await page.getByLabel('Your name').fill('Stranger');
  await page.getByLabel('Email').fill('stranger@example.com');
  await page.getByLabel('Password').fill('whatever-123');
  await page.getByRole('button', { name: 'Join', exact: true }).click();
  await page.getByText('That invite code is wrong.').waitFor();
  assert.equal((await q(`select count(*)::int n from auth.users where email = 'stranger@example.com'`))[0].n, 0);
  await context.close();
});

await step('log a new beer with a photo; the pub is found from GPS', async () => {
  await openLog(A.page);
  await photo(A.page, 35);
  await addNewBeer(A.page, { name: 'Table Beer', brewery: 'The Kernel', abv: 3.0 });
  // the name gives its style away, and the style list shows other names
  const styleSelect = A.page.getByLabel('Style');
  assert.equal(await styleSelect.inputValue(), 'Table Beer');
  assert.equal((await styleSelect.locator('option[value="Hazy IPA"]').textContent()).trim(), 'Hazy IPA (NEIPA)');
  await A.page.getByRole('button', { name: 'Use this beer' }).click();
  await A.page.getByText('New for the group: practice #1').waitFor();
  await pickRating(A.page, 8);
  // the group's words for the number picked, and all ten under “How we rate”, the one picked marked
  await A.page.locator('.rate-words', { hasText: '8 – would buy keg' }).waitFor();
  await A.page.getByRole('button', { name: 'How we rate' }).click();
  const guide = A.page.getByRole('dialog', { name: 'How we rate' });
  assert.equal(await guide.locator('li').count(), 10);
  assert.match(await guide.locator('li').nth(4).innerText(), /^5\s*average$/);
  assert.match(await guide.locator('li[aria-current="true"]').innerText(), /^8\s*would buy keg$/);
  await guide.getByRole('button', { name: 'Close' }).click();
  await guide.waitFor({ state: 'detached' });
  await A.page.getByRole('button', { name: /The Crown/ }).waitFor();
  await A.page.getByText('Picked from your location').waitFor();
  await A.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(A.page, /Practice beer #1 logged/);
  await eventually(
    `select b.name, b.brewery, b.style, b.abv::float, v.name venue, v.osm_id, l.rating, l.volume_ml, l.photo_path is not null has_photo, l.lat is not null has_pos
     from public.logs l join public.beers b on b.id = l.beer_id left join public.venues v on v.id = l.venue_id`,
    [{ name: 'Table Beer', brewery: 'The Kernel', style: 'Table Beer', abv: 3, venue: 'The Crown', osm_id: '1001', rating: 8, volume_ml: 568, has_photo: true, has_pos: true }],
  );
  assert.equal(fake.stats.uploads, 2, 'photo + thumbnail uploaded');
});

await step('the feed shows the log with its photo from storage', async () => {
  await A.page.locator('.hero-of', { hasText: /^practice beer$/ }).waitFor(); // one beer, not "1 practice beers"
  await A.page.getByRole('link', { name: /Table Beer/ }).first().waitFor();
  await A.page.waitForFunction(() => [...document.querySelectorAll('.thumb img')].some((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10_000 });
  assert.ok(fake.stats.downloads >= 1);
});

await step('a second member logs the same beer: new for them, not for the group', async () => {
  await joinGroup(B.page, 'Sam', 'sam@example.com');
  await B.page.getByText('Practice run').first().waitFor();
  await openLog(B.page);
  await photo(B.page, 20);
  await B.page.getByLabel('Search beers').fill('kernel table');
  await B.page.getByRole('button', { name: /Table Beer.*Group has it/ }).click();
  await B.page.getByText('New for you (the group already has it)').waitFor();
  await pickRating(B.page, 6);
  await B.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(B.page, /New for you/);
  await eventually(`select count(distinct beer_id)::int beers, count(*)::int logs from public.logs`, [{ beers: 1, logs: 2 }]);
});

await step('a log with no photo is saved but flagged as not counting', async () => {
  await openLog(B.page);
  await addNewBeer(B.page, { name: 'Yorkshire Stingo', brewery: 'Samuel Smith', style: 'Old Ale', abv: 8 });
  await B.page.getByRole('button', { name: 'Use this beer' }).click();
  await B.page.getByText('Won’t count: no photo').waitFor();
  await pickRating(B.page, 9);
  await B.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(B.page, /won’t count \(no photo\)/);
  await eventually(`select count(*)::int n from public.logs where photo_path is null`, [{ n: 1 }]);
});

await step('logging with no signal queues the log and uploads it later', async () => {
  await A.page.goto(`${site.url}/#/`);
  await A.page.getByText('Practice run').first().waitFor();
  await A.context.setOffline(true);
  await openLog(A.page);
  await photo(A.page, 50);
  await addNewBeer(A.page, { name: 'Faith', brewery: 'Northern Monk', style: 'Hazy IPA', abv: 5.4 });
  await A.page.getByRole('button', { name: 'Use this beer' }).click();
  await pickRating(A.page, 7);
  // no map server, but the pub from the last log (and its saved location) is offered
  await A.page.getByRole('button', { name: /The Crown/ }).waitFor();
  await A.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(A.page, /upload when you have signal/);
  await A.page.getByText('1 log waiting to upload').waitFor();
  await A.page.getByRole('link', { name: /Faith/ }).first().waitFor();
  assert.equal((await q(`select count(*)::int n from public.beers where name = 'Faith'`))[0].n, 0);
  await A.context.setOffline(false);
  await noPending(A.page);
  await eventually(
    `select v.name from public.logs l join public.beers b on b.id = l.beer_id join public.venues v on v.id = l.venue_id where b.name = 'Faith'`,
    [{ name: 'The Crown' }],
  );
});

await step('edit a log: new rating and a price', async () => {
  await A.page.getByRole('link', { name: /Faith/ }).first().click();
  await A.page.getByRole('link', { name: 'Edit' }).first().click();
  await A.page.getByRole('heading', { name: 'Edit log' }).waitFor();
  await pickRating(A.page, 9);
  await A.page.getByText('Time, price and notes').click();
  await A.page.getByLabel('Price (optional)').fill('5.40');
  await A.page.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(A.page, /Saved/);
  await eventually(`select l.rating, l.price_pence from public.logs l join public.beers b on b.id = l.beer_id where b.name = 'Faith'`, [
    { rating: 9, price_pence: 540 },
  ]);
});

await step('an edit made offline is kept and sent later', async () => {
  await A.page.goto(`${site.url}/#/`);
  await A.page.getByRole('link', { name: /Faith/ }).first().waitFor();
  await A.context.setOffline(true);
  await A.page.getByRole('link', { name: /Faith/ }).first().click();
  await A.page.getByRole('link', { name: 'Edit' }).first().click();
  await pickRating(A.page, 4);
  await A.page.getByRole('button', { name: 'Save changes' }).click();
  await expectToast(A.page, /upload when you have signal/);
  await A.page.getByRole('button', { name: 'It’s a duplicate' }).waitFor(); // back on the beer page
  await nav(A.page, '#/');
  await A.page.getByText('1 log waiting to upload').waitFor();
  await A.context.setOffline(false);
  await noPending(A.page);
  await eventually(`select l.rating from public.logs l join public.beers b on b.id = l.beer_id where b.name = 'Faith'`, [{ rating: 4 }]);
});

await step('a near-duplicate is caught, and duplicates can be merged', async () => {
  await A.page.goto(`${site.url}/#/`);
  await openLog(A.page);
  await A.page.getByLabel('Search beers').fill('Tabel Beer');
  await A.page.getByRole('button', { name: /Add .Tabel Beer. as a new beer/ }).click();
  await A.page.getByLabel('Brewery').fill('Kernel Brewery');
  await A.page.getByText('Is it one of these?').waitFor();
  // typed by the person: a new beer stays the main button
  assert.match(await A.page.getByRole('button', { name: 'No, it’s a different beer' }).getAttribute('class'), /\bprimary\b/);
  await A.page.getByRole('button', { name: 'No, it’s a different beer' }).click();
  await pickRating(A.page, 7);
  await photo(A.page, 30);
  await A.page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(A.page, /Logged|logged/);
  await noPending(A.page);
  await eventually(`select count(*)::int n from public.beers where name = 'Tabel Beer'`, [{ n: 1 }]);
  await A.page.getByRole('link', { name: /Tabel Beer/ }).first().click();
  await A.page.getByRole('button', { name: 'It’s a duplicate' }).click();
  await A.page.getByPlaceholder('Search…').fill('table beer');
  await A.page.getByRole('button', { name: /^Table Beer/ }).click();
  await A.page.getByRole('button', { name: 'Merge', exact: true }).click();
  await A.page.getByRole('heading', { name: 'Table Beer' }).first().waitFor();
  await eventually(
    `select (select count(*)::int from public.logs l join public.beers b on b.id = l.beer_id where b.name = 'Table Beer') table_logs,
            (select merged_into is not null from public.beers where name = 'Tabel Beer') merged`,
    [{ table_logs: 3, merged: true }],
  );
});

await step('rules can be changed before the start, by anyone', async () => {
  await B.page.goto(`${site.url}/#/me`);
  await B.page.getByLabel('Cider and perry count').uncheck();
  await B.page.getByRole('button', { name: 'Save rules' }).click();
  await expectToast(B.page, /Rules saved/);
  await eventually(`select count_cider from public.settings`, [{ count_cider: false }]);
  await B.page.getByLabel('Cider and perry count').check();
  await B.page.getByRole('button', { name: 'Save rules' }).click();
  await eventually(`select count_cider from public.settings`, [{ count_cider: true }]);
});

await step('the third member joins; a fourth is turned away', async () => {
  const C = await newPhone();
  await joinGroup(C.page, 'Alex', 'alex@example.com');
  await C.page.getByText('Practice run').first().waitFor();
  const D = await newPhone();
  await joinGroup(D.page, 'Extra', 'extra@example.com');
  await D.page.getByText(/The group is full/).waitFor();
  assert.equal((await q(`select count(*)::int n from public.profiles`))[0].n, 3);
  await C.context.close();
  await D.context.close();
});

await step('stats render, with a table view for each chart', async () => {
  await A.page.goto(`${site.url}/#/stats`);
  await A.page.getByRole('button', { name: 'Practice run' }).click();
  await A.page.getByRole('heading', { name: 'Different beers, practice run' }).waitFor();
  await A.page.getByRole('heading', { name: 'Pints by day of the week' }).waitFor();
  const toggles = await A.page.getByRole('button', { name: 'Show table' }).count();
  assert.ok(toggles >= 8, `expected table toggles, got ${toggles}`);
  await A.page.getByRole('button', { name: 'Show table' }).nth(1).click();
  await A.page.locator('table.data').nth(1).waitFor();
});

await step('the map has a tab of its own (Me moves to the top of Home); it lists the places with a position, for everyone or one person', async () => {
  const bar = A.page.getByRole('navigation', { name: 'Main' });
  await A.page.goto(`${site.url}/#/stats`);
  assert.deepEqual((await bar.locator('a').allInnerTexts()).map((t) => t.trim()), ['Home', 'Beers', '', 'Map', 'Stats']);
  await A.page.getByRole('link', { name: 'See them on a map' }).click();
  await A.page.getByRole('heading', { name: 'Map' }).waitFor();
  await bar.locator('a[aria-current="page"]', { hasText: 'Map' }).waitFor();
  // Me opens from the button at the top of Home, and goes back there
  await bar.getByRole('link', { name: 'Home', exact: true }).click();
  await A.page.getByRole('link', { name: 'Me', exact: true }).click();
  await A.page.getByRole('heading', { name: 'Me', exact: true }).waitFor();
  assert.equal(await bar.locator('a[aria-current="page"]').count(), 0);
  await A.page.getByRole('button', { name: 'Back' }).click();
  await A.page.getByRole('link', { name: 'Me', exact: true }).waitFor();
  await bar.getByRole('link', { name: 'Map', exact: true }).click();
  await A.page.getByRole('heading', { name: 'Map' }).waitFor();
  await A.page.getByRole('button', { name: 'Show table' }).click();
  const card = A.page.locator('.chart-card', { hasText: 'Where the pints were' });
  await card.locator('table.data', { hasText: 'The Crown' }).waitFor();
  assert.equal(await card.locator('table.data th', { hasText: 'Most pints' }).count(), 1);
  // one person: their pints only, and no “most pints” column
  await A.page.getByRole('group', { name: 'Whose pints' }).getByRole('button', { name: 'Sam' }).click();
  await card.locator('table.data').waitFor();
  assert.equal(await card.locator('table.data th', { hasText: 'Most pints' }).count(), 0);
  await A.page.getByRole('group', { name: 'Whose pints' }).getByRole('button', { name: 'Everyone' }).click();
  await card.getByRole('button', { name: 'Show map' }).click();
});

await step('the map: stars over OpenStreetMap’s streets (credited, told which site asks), with numbers, heat, nights out and areas', async () => {
  const chart = A.page.locator('.constellation');
  const map = chart.locator('.star-map.leaflet-container');
  await chart.locator('.star-layer svg .star').first().waitFor();
  await A.page.waitForFunction(tilesShown);
  await map.locator('.leaflet-control-attribution', { hasText: 'OpenStreetMap' }).waitFor();
  // the site sends no referrer anywhere else, but OpenStreetMap needs one: the site's address, never the page
  const origin = `${new URL(site.url).origin}/`;
  assert.ok(tileReferers.length > 0 && tileReferers.every((r) => r === origin), JSON.stringify([...new Set(tileReferers)]));
  const fills = await chart.locator('svg .star').evaluateAll((els) => els.map((e) => e.getAttribute('fill')));
  assert.ok(fills.length && fills.every((f) => /^var\(--(series-\d|group)\)$/.test(f)), JSON.stringify(fills));
  assert.match(await chart.locator('.scale-bar text').textContent(), /^\d+ (m|km)$/);
  // tap a star: its numbers, and a way to the place
  await chart.locator('svg .hit').first().dispatchEvent('click');
  const tip = chart.locator('.tooltip');
  await tip.waitFor();
  assert.match(await tip.innerText(), /pints?\n|pints?$/m);
  const open = A.page.getByRole('link', { name: /^Open .+ ›$/ });
  await open.waitFor();
  const name = (await open.textContent()).replace(/^Open | ›$/g, '');
  await open.click();
  await A.page.getByRole('heading', { name }).waitFor();
  await A.page.goBack();
  await chart.locator('svg .star').first().waitFor();
  // heat: hexagons with a scale
  const view = A.page.getByRole('group', { name: 'Show the pints as' });
  await view.getByRole('button', { name: 'Heat' }).click();
  await chart.locator('svg .hex').first().waitFor();
  assert.equal(await chart.locator('svg .star').count(), 0);
  await A.page.getByText(/The pints, added up in patches about \d/).waitFor();
  await chart.locator('svg .hex').first().dispatchEvent('click');
  assert.match(await chart.locator('.tooltip').innerText(), /pints?/);
  // nights out: the lines between places drunk at the same night, or a word that there are none yet
  await view.getByRole('button', { name: 'Nights out' }).click();
  const walks = await chart.locator('svg .walk').count();
  if (walks) await A.page.getByText(/nights? out at two or more places in .+\. The longest: \d+ places on/).waitFor();
  else await A.page.getByText('No nights out at two or more places here yet.').waitFor();
  // zoomed out, each area is one star; tapping one offers to zoom back in
  await view.getByRole('button', { name: 'Stars' }).click();
  await chart.locator('svg .star').first().waitFor();
  const places = await chart.locator('svg .star').count();
  const zoomedOut = A.page.getByText(/^Zoomed out, each star is a whole area/);
  for (let i = 0; i < 14 && !(await zoomedOut.isVisible()); i++) {
    await map.locator('.leaflet-control-zoom-out').click();
    await A.page.waitForTimeout(350);
  }
  await chart.locator('svg .star').first().waitFor();
  const areas = await chart.locator('svg .star').count();
  assert.ok(areas >= 1 && areas <= places, `${areas} of ${places}`);
  await chart.locator('svg .hit').first().dispatchEvent('click');
  assert.match(await chart.locator('.tooltip').innerText(), /\d+\s*places?/);
  await A.page.getByRole('button', { name: /^Zoom in to / }).click();
  await zoomedOut.waitFor({ state: 'detached' });
  await A.page.waitForFunction((n) => document.querySelectorAll('.star-layer svg .star').length === n, places);
  // the map has the screen to itself, so one finger moves it, and the page never scrolls
  assert.ok(await map.evaluate((el) => el.classList.contains('leaflet-touch-drag')));
  assert.equal(await map.evaluate((el) => getComputedStyle(el).touchAction), 'none');
  assert.ok(await A.page.evaluate(() => (({ scrollHeight, clientHeight }) => scrollHeight <= clientHeight + 1)(document.querySelector('main.app'))), 'the map tab scrolls');
  const dragged = await chart.locator('svg .hit').first().getAttribute('data-star');
  const where = () => chart.locator(`svg .hit[data-star="${dragged}"]`).evaluate((c) => [Number(c.getAttribute('cx')), Number(c.getAttribute('cy'))]);
  const [x1, y1] = await where();
  const frame = await map.boundingBox();
  const [fx, fy] = [frame.x + frame.width / 2, frame.y + frame.height / 2];
  const finger = await A.context.newCDPSession(A.page);
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fx, y: fy }] });
  for (let i = 1; i <= 8; i++) await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: fx - i * 8, y: fy + i * 4 }] });
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await finger.detach();
  await A.page.waitForTimeout(500);
  const [x2, y2] = await where();
  assert.ok(x2 - x1 < -40 && y2 - y1 > 20, `the star moved by ${x2 - x1}, ${y2 - y1}`);
  assert.equal(await A.page.evaluate(() => document.querySelector('main.app').scrollTop + scrollY), 0);
  // the streets can go: then no tile is asked for, and the stars are on a night sky
  await A.page.getByRole('button', { name: 'Hide the streets' }).click();
  await A.page.waitForFunction(() => !document.querySelector('.star-map img.leaflet-tile') && document.querySelector('.star-map').classList.contains('sky'));
  const asked = tileReferers.length;
  await map.locator('.leaflet-control-zoom-in').click();
  await A.page.waitForTimeout(400);
  assert.equal(tileReferers.length, asked);
  assert.ok((await chart.locator('svg .star').count()) > 0);
  await A.page.getByRole('button', { name: 'Show the streets' }).click();
  await A.page.waitForFunction(tilesShown);
  assert.ok(!(await map.evaluate((el) => el.classList.contains('sky'))));
  // with no signal the tiles fail, and it says so; the stars stay, on the sky
  await A.context.unroute(/tile\.openstreetmap\.org/);
  await A.context.route(/tile\.openstreetmap\.org/, (route) => route.abort('internetdisconnected'));
  await A.page.reload();
  await A.page.getByText('The street map didn’t load (no signal?). The stars are still shown.').waitFor();
  assert.ok((await chart.locator('svg .star').count()) > 0);
  assert.ok(await map.evaluate((el) => el.classList.contains('sky')));
  await A.context.unroute(/tile\.openstreetmap\.org/);
  await A.context.route(/tile\.openstreetmap\.org/, tileRoute);
});

await step('a member can only edit their own logs', async () => {
  const theirs = (await q(`select l.id from public.logs l join public.profiles p on p.id = l.user_id where p.display_name = 'Sam' limit 1`))[0].id;
  await A.page.goto(`${site.url}/#/edit/${theirs}`);
  await A.page.getByText('You can only change your own logs.').waitFor();
});

await step('with the main map server down, nearby places come from the backup; with all down, it says why', async () => {
  const { context, page } = B;
  const openPlaces = async ({ forget = false } = {}) => {
    await page.goto(`${site.url}/#/`);
    if (forget) {
      await page.evaluate(() => localStorage.removeItem('beer1000-places')); // places this phone found before
      await q('delete from public.map_places'); // and those the group's logs shared
    }
    await page.reload(); // forgets places found in the last half hour
    await openLog(page);
    await page.getByRole('button', { name: /The Crown/ }).click(); // already a group place, so picked either way
    await page.getByRole('heading', { name: 'Where are you?' }).waitFor();
  };
  let overpassAsked = 0;
  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => {
    overpassAsked++;
    return route.fulfill({ status: 502, body: 'Bad Gateway' });
  });
  await openPlaces();
  await page.getByRole('button', { name: /North Bar/ }).waitFor(); // only the map knows it

  // everything down, and nothing found here before, by this phone or the group
  await context.unroute(/photon/);
  await context.route(/photon/, (route) => route.abort('connectionrefused'));
  overpassAsked = 0;
  await openPlaces({ forget: true });
  await page
    .getByText('Couldn’t load nearby places: no signal, or the free map services are busy. Places your group has used still show.')
    .waitFor();
  await page.getByText('overpass-api.de: error 502 (twice) · photon.komoot.io: couldn’t connect (twice)').waitFor();
  assert.equal(overpassAsked, 2, 'a server that turned the query away is asked once more');
  assert.equal(await page.getByRole('button', { name: /North Bar/ }).count(), 0);
  if (SHOTS) {
    mkdirSync(join(root, 'tests', 'e2e', 'shots'), { recursive: true });
    await page.screenshot({ path: join(root, 'tests', 'e2e', 'shots', 'places-error.png') });
  }

  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill(json(OSM)));
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: /North Bar/ }).waitFor();

  // everything down again: the places this phone found here a moment ago still show
  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
  await openPlaces();
  await page.getByText('Showing places found here before, and places your group has used.', { exact: false }).waitFor();
  await page.getByRole('button', { name: /North Bar/ }).waitFor();
  if (SHOTS) await page.screenshot({ path: join(root, 'tests', 'e2e', 'shots', 'places-remembered.png') });

  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill(json(OSM)));
  await context.unroute(/photon/);
  await context.route(/photon/, (route) => route.fulfill(json(PHOTON)));
});

const FESTIVAL = `CASK BAR
Abbeydale | Moonshine | 4.3% | Pale
The Kernel | Table Beer | 3.0% | Pale
Samuel Smith | Yorkshire Stingo | 8% | Old Ale
Thornbridge | Jaipur | 5.9% | IPA
Thornbridge | JAIPUR | 5.9% | IPA
KEG BAR
Northern Monk | Faith | 5.4% | Hazy Pale
Mystery Ale 4.0%
Kirkstall Three Swords 4.5%`;
let listId;

await step('a pasted festival list is checked, saved and shared', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/beers`);
  await page.getByRole('link', { name: 'Lists' }).click();
  await page.getByText('No lists of your own yet').waitFor();
  await page.getByRole('link', { name: 'New list' }).click();
  await page.getByLabel('Name').fill('Leeds Beer Festival');
  await page.getByLabel('The beers').fill(FESTIVAL);
  await page.getByText('Left out as headings: CASK BAR, KEG BAR.').waitFor();
  await page.getByText('1 repeat left out.').waitFor();
  await page.getByText('2 lines have no brewery and will be left out: “Mystery Ale” (line 9), “Kirkstall Three Swords” (line 10).', { exact: false }).waitFor();
  // 5 beers: Jaipur once; Table Beer and Faith are Jamie’s; Stingo was logged without a photo, so it’s still new
  await page.getByText('3 new to the group', { exact: false }).first().waitFor();
  const preview = page.getByLabel('Preview');
  assert.equal(await preview.locator('.item').count(), 5);
  await preview.locator('.item', { hasText: 'Table Beer' }).getByText('You’ve had it').waitFor();
  if (SHOTS) await page.screenshot({ path: shot('list-new.png'), fullPage: true, style: WHOLE });
  await page.getByRole('button', { name: 'Save list (5 beers)' }).click();
  await expectToast(page, /Saved “Leeds Beer Festival”: 5 beers/);
  await page.getByRole('heading', { name: 'Leeds Beer Festival' }).waitFor();
  const lists = await q(`select id, name, item_count from public.beer_lists`);
  assert.deepEqual(lists.map(({ name, item_count }) => ({ name, item_count })), [{ name: 'Leeds Beer Festival', item_count: 5 }]);
  listId = lists[0].id;
  assert.deepEqual(
    (await q(`select name, brewery, style, abv::float from public.beer_list_items order by pos`)).map((r) => `${r.brewery}/${r.name}/${r.style}/${r.abv}`),
    ['Abbeydale/Moonshine/Pale Ale/4.3', 'The Kernel/Table Beer/Pale Ale/3', 'Samuel Smith/Yorkshire Stingo/Old Ale/8', 'Thornbridge/Jaipur/IPA/5.9', 'Northern Monk/Faith/Hazy Pale Ale/5.4'],
  );
});

await step('the list shows what’s new to the group; a beer logged from it ticks off', async () => {
  const { page } = A;
  await page.getByRole('button', { name: 'New (3)' }).waitFor();
  assert.deepEqual(await page.locator('.card.list .item .ellipsis[style*="font-weight: 600"]').allInnerTexts(), ['Moonshine', 'Yorkshire Stingo', 'Jaipur']);
  if (SHOTS) await page.screenshot({ path: shot('list.png'), fullPage: true, style: WHOLE });
  await page.getByRole('button', { name: /^Jaipur/ }).click();
  await page.getByRole('heading', { name: 'Log a beer' }).waitFor();
  await page.getByText('From the list “Leeds Beer Festival”').waitFor();
  assert.equal(await page.getByLabel('Brewery').inputValue(), 'Thornbridge');
  assert.equal(await page.getByLabel('ABV %').inputValue(), '5.9');
  await page.getByRole('button', { name: 'Use this beer' }).click();
  await photo(page, 45);
  await pickRating(page, 9);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/);
  // back on the list, where Jaipur is no longer new
  await page.getByRole('button', { name: 'New (2)' }).waitFor();
  await page.getByRole('button', { name: 'All (5)' }).click();
  await page.getByRole('button', { name: /^Jaipur.*You’ve had it/ }).waitFor();
  await eventually(`select count(*)::int n from public.logs l join public.beers b on b.id = l.beer_id where b.name = 'Jaipur'`, [{ n: 1 }]);
  // a beer the group has is picked straight away
  await page.getByRole('button', { name: /^Faith/ }).click();
  await page.locator('.picked', { hasText: 'Faith' }).waitFor();
  await page.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Throw away' }).click();
});

await step('beers on lists turn up when searching for a beer to log', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await page.getByLabel('Search beers').fill('moonsh');
  await page.getByText('On lists', { exact: true }).waitFor();
  if (SHOTS) await page.screenshot({ path: shot('list-search.png'), style: QUIET });
  await page.getByRole('button', { name: /^Moonshine.*Leeds Beer Festival/ }).click();
  await page.getByText('From the list “Leeds Beer Festival”').waitFor();
  assert.equal(await page.getByLabel('Beer name').inputValue(), 'Moonshine');
  await page.getByRole('button', { name: 'Cancel' }).click();
});

await step('the other phone gets the list, and can read it with no signal', async () => {
  const { page, context } = B;
  await page.goto(`${site.url}/#/lists`);
  await page.reload();
  await page.getByRole('link', { name: /Leeds Beer Festival/ }).click();
  // Sam had Table Beer; Jaipur and Faith are Jamie’s
  await page.getByRole('button', { name: 'New to me (4)' }).click();
  await page.getByRole('button', { name: /^Jaipur.*Group has it/ }).waitFor();
  await context.setOffline(true);
  await nav(page, '#/');
  await nav(page, `#/list/${listId}`);
  await page.getByRole('button', { name: 'New (2)' }).waitFor();
  await context.setOffline(false);
});

await step('a list can be changed and deleted by anyone in the group', async () => {
  const { page } = B;
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByLabel('Name').fill('Leeds Beer Festival 2027');
  const text = await page.getByLabel('The beers').inputValue();
  assert.ok(text.startsWith('Abbeydale – Moonshine – Pale Ale – 4.3%'), text);
  await page.getByLabel('The beers').fill(`${text}\nKirkstall – Three Swords – 4.5%`);
  await page.getByRole('button', { name: 'Save list (6 beers)' }).click();
  await page.getByRole('heading', { name: 'Leeds Beer Festival 2027' }).waitFor();
  await eventually(`select name, item_count from public.beer_lists`, [{ name: 'Leeds Beer Festival 2027', item_count: 6 }]);
  await page.getByRole('link', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Delete list' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByText('No lists of your own yet').waitFor();
  await eventually(`select count(*)::int n from public.beer_lists where deleted_at is null`, [{ n: 0 }]);
  // the first phone hears about it
  await A.page.goto(`${site.url}/#/lists`);
  await A.page.reload();
  await A.page.getByText('No lists of your own yet').waitFor();
});

await step('before the database update, lists say they aren’t switched on', async () => {
  await q(`alter function public.get_lists(timestamptz) rename to get_lists_hidden`);
  try {
    const { page } = B;
    await page.goto(`${site.url}/#/lists`);
    await page.reload();
    await page.getByText('Lists aren’t switched on yet', { exact: false }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'New list' }).count(), 0);
    // the starter lists need no database
    await page.getByRole('link', { name: /^Cask classics/ }).click();
    await page.getByRole('heading', { name: 'Cask classics' }).waitFor();
  } finally {
    await q(`alter function public.get_lists_hidden(timestamptz) rename to get_lists`);
  }
});

await step('starter lists come with the app: look through one, and log from it', async () => {
  const { page, context } = A;
  await page.goto(`${site.url}/#/lists`);
  await page.reload();
  const starter = page.getByLabel('Starter lists');
  await starter.getByRole('link', { name: /^Cask classics.*86 beers/ }).waitFor();
  assert.equal(await starter.locator('.item').count(), 6);
  if (SHOTS) await page.screenshot({ path: shot('starter-lists.png'), fullPage: true, style: WHOLE });
  // readable with no signal: it comes with the app
  await context.setOffline(true);
  await starter.getByRole('link', { name: /^Cask classics/ }).click();
  await page.getByRole('heading', { name: 'Cask classics' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Edit' }).count(), 0, 'starter lists are read-only');
  await page.getByText('A starter list that comes with the app.', { exact: false }).waitFor();
  if (SHOTS) await page.screenshot({ path: shot('starter-list.png'), style: QUIET });
  await context.setOffline(false);
  await page.getByLabel('Search this list').fill('landlord');
  await page.getByRole('button', { name: /^Landlord.*Timothy Taylor.*New/ }).click();
  await page.getByText('From the starter list “Cask classics”: check it against the pump clip or can.').waitFor();
  assert.equal(await page.getByLabel('Brewery').inputValue(), 'Timothy Taylor');
  assert.equal(await page.getByLabel('Style').inputValue(), 'Pale Ale');
  assert.equal(await page.getByLabel('ABV %').inputValue(), '4.3');
  await page.getByRole('button', { name: 'Use this beer' }).click();
  await photo(page, 30);
  await pickRating(page, 8);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/);
  // back on the list: Landlord is no longer new
  await page.getByRole('heading', { name: 'Cask classics' }).waitFor();
  await page.getByRole('button', { name: 'All (86)' }).click();
  await page.getByLabel('Search this list').fill('landlord');
  await page.getByRole('button', { name: /^Landlord.*You’ve had it/ }).waitFor();
  await eventually(`select b.brewery, b.style, b.abv::float from public.logs l join public.beers b on b.id = l.beer_id where b.name = 'Landlord'`, [
    { brewery: 'Timothy Taylor', style: 'Pale Ale', abv: 4.3 },
  ]);
  // and starter beers turn up when searching for a beer to log
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await page.getByLabel('Search beers').fill('doom');
  await page.getByRole('button', { name: /^Doom Bar.*Sharp's.*Cask classics/ }).click();
  assert.equal(await page.getByLabel('Brewery').inputValue(), "Sharp's");
  await page.getByRole('button', { name: 'Cancel' }).click();
});

await step('scanning a barcode fills in the beer from Open Food Facts', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await photo(page, 40);
  await scan(page, '5012345678900');
  await page.getByText('From Open Food Facts · barcode 5012345678900. Check it against the can or pump clip.').waitFor({ timeout: 20_000 });
  assert.equal(await page.getByLabel('Beer name').inputValue(), 'Halcyon');
  assert.equal(await page.getByLabel('Brewery').inputValue(), 'Thornbridge');
  assert.equal(await page.getByLabel('Style').inputValue(), 'IPA');
  assert.equal(await page.getByLabel('ABV %').inputValue(), '7.4');
  if (SHOTS) await page.screenshot({ path: shot('off-scan.png'), fullPage: true, style: PAGE });
  await page.getByRole('button', { name: 'Use this beer' }).click();
  await pickRating(page, 8);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/);
  await eventually(`select name, brewery, style, abv::float from public.beers where name = 'Halcyon'`, [
    { name: 'Halcyon', brewery: 'Thornbridge', style: 'IPA', abv: 7.4 },
  ]);
});

await step('another phone scanning the same can gets the group’s beer, not a new one', async () => {
  const { page } = B;
  await page.goto(`${site.url}/#/`);
  await page.reload(); // picks up the beer the other phone just added
  await page.getByText('Halcyon').first().waitFor();
  await openLog(page);
  const before = offRequests.length;
  await scan(page, '5012345678900');
  await page.locator('.picked', { hasText: 'Halcyon' }).waitFor({ timeout: 20_000 });
  await page.locator('.picked', { hasText: 'Group has it' }).waitFor();
  assert.equal(offRequests.length, before + 1);
});

await step('a barcode Open Food Facts doesn’t know is typed in once, then remembered', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await photo(page, 15);
  await scan(page, '4006381333931');
  await page.getByText('Barcode 4006381333931 isn’t on Open Food Facts yet. Type the beer in and this phone will remember it.').waitFor({ timeout: 20_000 });
  await page.getByLabel('Beer name').fill('Wild Swan');
  await page.getByLabel('Brewery').fill('Thornbridge');
  await page.getByRole('button', { name: 'Use this beer' }).click();
  await pickRating(page, 7);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/);
  await eventually(`select count(*)::int n from public.beers where name = 'Wild Swan'`, [{ n: 1 }]);
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  const before = offRequests.length;
  await scan(page, '4006381333931');
  await page.locator('.picked', { hasText: 'Wild Swan' }).waitFor({ timeout: 20_000 });
  assert.equal(offRequests.length, before, 'no lookup for a can this phone has seen');
});

await step('a photo with no readable barcode says so', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await scan(page, null);
  await page.getByText('Couldn’t read a barcode in that photo.', { exact: false }).waitFor({ timeout: 20_000 });
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  assert.equal(await page.getByText('Couldn’t read a barcode', { exact: false }).count(), 0);
});

await step('Open Food Facts is searched on a tap, never while typing', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  const before = offRequests.length;
  await page.getByLabel('Search beers').fill('neck oil');
  await page.waitForTimeout(400);
  assert.equal(offRequests.length, before, 'typing alone asks nothing');
  if (SHOTS) await page.screenshot({ path: shot('off-search-row.png'), style: QUIET });
  await page.getByRole('button', { name: 'Search Open Food Facts for “neck oil”' }).click();
  await page.getByText('On Open Food Facts', { exact: true }).waitFor();
  const sent = offRequests.at(-1).searchParams;
  assert.deepEqual([sent.get('search_terms'), sent.get('tag_0')], ['neck oil', 'alcoholic-beverages']);
  // two sizes of the same beer show once; the wine doesn't show at all
  assert.equal(await page.getByRole('button', { name: /^Neck Oil Session IPA/ }).count(), 1);
  assert.equal(await page.getByRole('button', { name: /Chardonnay/ }).count(), 0);
  await page.getByRole('button', { name: /^Gamma Ray American Pale Ale/ }).waitFor();
  if (SHOTS) await page.screenshot({ path: shot('off-search.png'), fullPage: true, style: PAGE });
  await page.getByRole('button', { name: /^Neck Oil Session IPA/ }).click();
  await page.getByText('From Open Food Facts. Check it against the can or pump clip.').waitFor();
  assert.equal(await page.getByLabel('Brewery').inputValue(), 'Beavertown');
  assert.equal(await page.getByLabel('Style').inputValue(), 'Session IPA');
  assert.equal(await page.getByLabel('ABV %').inputValue(), '4.3');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.getByLabel('Search beers').fill('busy');
  await page.getByRole('button', { name: 'Search Open Food Facts for “busy”' }).click();
  await page.getByText('Open Food Facts is busy. Try again in a minute.').waitFor();
  await page.locator('.banner', { hasText: 'busy' }).getByRole('button', { name: 'Try again' }).waitFor();
  if (SHOTS) await page.screenshot({ path: shot('off-busy.png'), style: QUIET });
});

await step('a scanned can close to a beer logged from a list asks first, then is remembered as that beer', async () => {
  const { page } = A;
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  await scan(page, '5012345678917');
  // Open Food Facts calls it “Jaipur IPA”; the group logged “Jaipur” from the festival list
  await page.getByText('From Open Food Facts · barcode 5012345678917. Check it against the can or pump clip.').waitFor({ timeout: 20_000 });
  assert.equal(await page.getByLabel('Beer name').inputValue(), 'Jaipur IPA');
  if (SHOTS) await page.screenshot({ path: shot('off-near-list.png'), fullPage: true, style: PAGE });
  // read off a can, so the group’s beer is the main button and a new beer the second choice
  const match = page.locator('.banner', { hasText: 'Is it one of these?' }).getByRole('button', { name: 'Jaipur · Thornbridge' });
  assert.match(await match.getAttribute('class'), /\bprimary\b/);
  assert.doesNotMatch(await page.getByRole('button', { name: 'No, it’s a different beer' }).getAttribute('class'), /\bprimary\b/);
  await match.click();
  await page.locator('.picked', { hasText: 'You’ve had it' }).waitFor();
  assert.equal(await page.locator('.picked .ellipsis').first().innerText(), 'Jaipur');
  // the next scan of that can on this phone is the group’s Jaipur straight away
  await page.goto(`${site.url}/#/`);
  await openLog(page);
  const before = offRequests.length;
  await scan(page, '5012345678917');
  await page.locator('.picked', { hasText: 'You’ve had it' }).waitFor({ timeout: 20_000 });
  assert.equal(await page.locator('.picked .ellipsis').first().innerText(), 'Jaipur');
  assert.equal(offRequests.length, before, 'no lookup for a can this phone has seen');
  await eventually(`select name from public.beers where name ilike 'jaipur%'`, [{ name: 'Jaipur' }]);
});

await step('a beer logged at a pub shares the places around it with the group; one logged at Home shares nothing', async () => {
  const sent = () => fake.stats.rpc.save_map_places ?? 0;
  await q('delete from public.map_places');
  const { page } = A;
  const logTableBeer = async () => {
    await page.goto(`${site.url}/#/`);
    await page.reload(); // forgets places found in the last half hour, so the map is asked
    await openLog(page);
    await page.getByLabel('Search beers').fill('kernel table');
    await page.getByRole('button', { name: /^Table Beer.*You’ve had it/ }).click();
    await pickRating(page, 7);
  };

  // at the pub: what the map found around it goes to the group's list
  const before = sent();
  await logTableBeer();
  await page.getByText('Picked from your location').waitFor();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/i);
  await eventually(`select name, kind, osm_type from public.map_places order by name`, [
    { name: 'Bottle Shop', kind: 'shop', osm_type: 'way' },
    { name: 'North Bar', kind: 'bar', osm_type: 'node' },
    { name: 'Pizza Place', kind: 'restaurant', osm_type: 'node' },
    { name: 'The Crown', kind: 'pub', osm_type: 'node' },
  ]);
  assert.equal(sent(), before + 1);

  // another phone that has never looked here, with the map services down, still lists them
  const other = B;
  await other.context.unroute(/overpass/);
  await other.context.route(/overpass/, (route) => route.fulfill({ status: 502, body: 'Bad Gateway' }));
  await other.context.unroute(/photon/);
  await other.context.route(/photon/, (route) => route.abort('connectionrefused'));
  await other.page.goto(`${site.url}/#/`);
  await other.page.evaluate(() => localStorage.removeItem('beer1000-places'));
  await other.page.reload();
  await openLog(other.page);
  await other.page.getByRole('button', { name: /The Crown/ }).click();
  await other.page.getByRole('heading', { name: 'Where are you?' }).waitFor();
  await other.page.getByText('Showing places found here before, and places your group has used.', { exact: false }).waitFor();
  await other.page.getByRole('button', { name: /North Bar/ }).waitFor();
  if (SHOTS) await other.page.screenshot({ path: join(root, 'tests', 'e2e', 'shots', 'places-shared.png') });
  await other.context.unroute(/overpass/);
  await other.context.route(/overpass/, (route) => route.fulfill(json(OSM)));
  await other.context.unroute(/photon/);
  await other.context.route(/photon/, (route) => route.fulfill(json(PHOTON)));

  // at Home, where the map finds the pub next door: nothing is shared
  await A.context.unroute(/overpass/);
  await A.context.route(/overpass/, (route) =>
    route.fulfill(json({ elements: [{ type: 'node', id: 990001, lat: HERE.latitude + 0.0005, lon: HERE.longitude, tags: { amenity: 'pub', name: 'The Neighbour' } }] })),
  );
  await logTableBeer();
  await page.locator('button.picked').click(); // the place row
  await page.getByRole('heading', { name: 'Where are you?' }).waitFor();
  await page.getByRole('button', { name: /The Neighbour/ }).waitFor(); // the map was asked
  await page.getByRole('button', { name: /Your home’s location is never saved/ }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(page, /logged/i);
  await noPending(page);
  assert.equal(sent(), before + 1, 'nothing sent from Home');
  assert.deepEqual(await q(`select name from public.map_places where name = 'The Neighbour'`), []);
  await A.context.unroute(/overpass/);
  await A.context.route(/overpass/, (route) => route.fulfill(json(OSM)));
});

await step('a beer from two days ago: nothing is picked from where you are now, the place is found by postcode or name, and no position is kept', async () => {
  const { page, context } = A;
  const sent = () => fake.stats.rpc.save_map_places ?? 0;
  const before = sent();
  // the last step's beer at The Crown, logged there and then, kept the phone's position
  assert.deepEqual(
    await q(`select l.lat is not null as kept from public.logs l join public.venues v on v.id = l.venue_id where v.name = 'The Crown' order by l.created_at desc limit 1`),
    [{ kept: true }],
  );

  // Headingley, a couple of miles away: what postcodes.io and the map know there
  const LS6 = { lat: 53.8196, lng: -1.5768 };
  const NEAR_LS6 = {
    elements: [
      { type: 'node', id: 3001, lat: 53.8199, lon: -1.5771, tags: { amenity: 'pub', name: 'The Cricketers', 'addr:street': 'Cardigan Road', 'addr:city': 'Leeds' } },
      { type: 'node', id: 3002, lat: 53.8189, lon: -1.5759, tags: { amenity: 'bar', name: 'Oak Tap' } },
    ],
  };
  const postcodes = [];
  await context.route(/api\.postcodes\.io/, (route) => {
    const path = new URL(route.request().url()).pathname;
    postcodes.push(decodeURIComponent(path));
    if (path === '/postcodes/LS6%203HE') return route.fulfill(json({ status: 200, result: { postcode: 'LS6 3HE', latitude: LS6.lat, longitude: LS6.lng } }));
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ status: 404, error: 'Postcode not found' }) });
  });
  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => {
    const query = new URLSearchParams(route.request().postData() ?? '').get('data') ?? '';
    const lat = Number(query.match(/around:\d+,([-\d.]+),/)?.[1]);
    return route.fulfill(json(lat > 53.81 ? NEAR_LS6 : OSM));
  });
  const searches = [];
  await context.unroute(/photon/);
  await context.route(/photon/, (route) => {
    const url = new URL(route.request().url());
    if (url.pathname !== '/api') return route.fulfill(json(PHOTON));
    searches.push(url.searchParams);
    return route.fulfill(
      json({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [-1.0786, 53.9581] },
            properties: { osm_type: 'N', osm_id: 4001, osm_key: 'amenity', osm_value: 'pub', name: 'Crown & Anchor', street: 'Fossgate', city: 'York' },
          },
        ],
      }),
    );
  });

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(Date.now() - 2 * 86_400_000));
  const startBeer = async () => {
    await page.goto(`${site.url}/#/`);
    await page.reload();
    await openLog(page);
    await page.getByLabel('Search beers').fill('kernel table');
    await page.getByRole('button', { name: /^Table Beer.*You’ve had it/ }).click();
    await pickRating(page, 6);
    await page.getByText('Picked from your location').waitFor(); // The Crown, where the phone is
  };
  const earlierBeer = async () => {
    await startBeer();
    await page.getByText('Time, price and notes').click();
    await page.getByLabel('When').fill(`${day}T21:00`);
    // where the phone is now doesn't say where it was
    await page.getByText('This beer is from earlier: tap to pick where you were').waitFor();
    assert.equal(await page.locator('button.picked .ellipsis').first().innerText(), 'No place');
    await page.locator('button.picked').click(); // the place row
    await page.getByRole('heading', { name: 'Where were you?' }).waitFor();
    await page.getByText('Near you now', { exact: true }).waitFor();
  };
  const save = async () => {
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expectToast(page, /logged/i);
    await noPending(page);
  };
  const last = async () =>
    q(`select v.name, v.osm_id::int as osm_id, l.lat, l.lng, l.accuracy_m,
         to_char(l.drunk_at at time zone 'Europe/London', 'YYYY-MM-DD HH24:MI') as at
       from public.logs l left join public.venues v on v.id = l.venue_id order by l.created_at desc limit 1`);
  const shot = (name) => SHOTS && page.screenshot({ path: join(root, 'tests', 'e2e', 'shots', name) });

  // by postcode: the places around it
  await earlierBeer();
  await page.getByLabel('Find a place').fill('ls6 3he');
  await page.getByRole('button', { name: 'Find places near LS6 3HE' }).click();
  await page.getByText('Near LS6 3HE', { exact: true }).waitFor();
  assert.deepEqual(postcodes, ['/postcodes/LS6 3HE']);
  await page.getByRole('button', { name: /^Oak Tap/ }).waitFor();
  await shot('places-postcode.png');
  await page.getByRole('button', { name: /^The Cricketers/ }).click();
  await page.locator('button.picked', { hasText: 'The Cricketers' }).waitFor();
  await save();
  assert.deepEqual(await last(), [{ name: 'The Cricketers', osm_id: 3001, lat: null, lng: null, accuracy_m: null, at: `${day} 21:00` }]);

  // a postcode that isn't in use says so
  await earlierBeer();
  await page.getByLabel('Find a place').fill('ZZ1 1ZZ');
  await page.getByRole('button', { name: 'Find places near ZZ1 1ZZ' }).click();
  await page.getByText('ZZ1 1ZZ isn’t a postcode in use.', { exact: false }).waitFor();

  // by name: the map's search, nearer the phone first
  await page.getByLabel('Find a place').fill('crown anchor');
  await page.getByRole('button', { name: 'Search the map for “crown anchor”' }).click();
  await page.getByText('On the map: “crown anchor”', { exact: true }).waitFor();
  assert.deepEqual([searches[0].get('q'), searches[0].get('lat'), searches[0].get('lon')], ['crown anchor', '53.80', '-1.55']);
  await shot('places-search.png');
  await page.getByRole('button', { name: /^Crown & Anchor.*Fossgate, York/ }).click();
  await save();
  assert.deepEqual(await last(), [{ name: 'Crown & Anchor', osm_id: 4001, lat: null, lng: null, accuracy_m: null, at: `${day} 21:00` }]);

  // typed in by hand: for an earlier beer it gets no position…
  await earlierBeer();
  await page.getByRole('button', { name: 'Somewhere not listed' }).click();
  await page.getByText('This beer isn’t from just now, so it’s saved without a location', { exact: false }).waitFor();
  await page.getByLabel('Name of the place').fill('Garden Party');
  await page.getByRole('button', { name: 'Use this place' }).click();
  await save();
  assert.deepEqual(await q(`select lat, lng from public.venues where name = 'Garden Party'`), [{ lat: null, lng: null }]);
  assert.deepEqual((await last()).map(({ lat, lng }) => ({ lat, lng })), [{ lat: null, lng: null }]);
  assert.equal(sent(), before, 'nothing shared for a beer from earlier');

  // …and for a beer from now it's pinned where the phone is, as before. (On the
  // other phone, a couple of miles away: pinned next to The Crown, it would
  // make The Crown a close call for every later log.)
  const away = { latitude: 53.8231, longitude: -1.5602 };
  const other = B.page;
  await B.context.setGeolocation({ ...away, accuracy: 20 });
  await other.goto(`${site.url}/#/`);
  await other.reload();
  await openLog(other);
  await other.getByLabel('Search beers').fill('kernel table');
  await other.getByRole('button', { name: /^Table Beer/ }).click();
  await pickRating(other, 6);
  await other.locator('button.picked').click();
  await other.getByRole('heading', { name: 'Where are you?' }).waitFor();
  await other.getByRole('button', { name: 'Somewhere not listed' }).click();
  await other.getByText('It’s saved at your current location so it shows up next time you’re there.').waitFor();
  await other.getByLabel('Name of the place').fill('Pop-up Bar');
  await other.getByRole('button', { name: 'Use this place' }).click();
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(other, /logged/i);
  await noPending(other);
  const [pinned] = await q(`select lat, lng from public.venues where name = 'Pop-up Bar'`);
  assert.ok(Math.abs(pinned.lat - away.latitude) < 0.001 && Math.abs(pinned.lng - away.longitude) < 0.001, JSON.stringify(pinned));
  await B.context.setGeolocation({ ...HERE, accuracy: 20 });
  assert.equal(sent(), before + 1, 'a beer from now at a place shares what the map found');

  await context.unroute(/api\.postcodes\.io/);
  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill(json(OSM)));
  await context.unroute(/photon/);
  await context.route(/photon/, (route) => route.fulfill(json(PHOTON)));
});

await step('places typed in by hand are listed once when the map finds them, and the one picked is linked to the map', async () => {
  const { page: other, context } = B;
  // where the last step pinned the Pop-up Bar: the map has it about 30 m off,
  // and the Garden Party (typed in with no position at all) up the road
  const away = { latitude: 53.8231, longitude: -1.5602 };
  const NEAR_AWAY = {
    elements: [
      { type: 'node', id: 3101, lat: 53.82337, lon: -1.5602, tags: { amenity: 'bar', name: 'Pop-Up Bar', 'addr:street': 'Kirkstall Road', 'addr:city': 'Leeds' } },
      { type: 'node', id: 3102, lat: 53.8242, lon: -1.5602, tags: { amenity: 'pub', name: 'The Garden Party' } },
      { type: 'node', id: 3103, lat: 53.8236, lon: -1.5612, tags: { amenity: 'pub', name: 'The Fleece' } },
    ],
  };
  const venues = () =>
    q(`select name, osm_type, osm_id::int as osm_id, round(lat::numeric, 5)::float8 as lat, address
       from public.venues where name ilike any (array['%pop-up bar%', '%garden party%']) order by name`);
  const [garden, popUp] = await venues();
  assert.deepEqual([garden.osm_id, popUp.osm_id, garden.lat], [null, null, null]);

  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill(json(NEAR_AWAY)));
  await context.setGeolocation({ ...away, accuracy: 20 });
  await other.goto(`${site.url}/#/`);
  await other.reload();
  await openLog(other);
  await other.getByLabel('Search beers').fill('kernel table');
  await other.getByRole('button', { name: /^Table Beer/ }).click();
  await pickRating(other, 7);
  await other.locator('button.picked', { hasText: 'Pop-up Bar' }).waitFor();
  await other.locator('button.picked').click();
  const sheet = other.getByRole('dialog', { name: 'Where are you?' });
  await sheet.locator('button.item', { hasText: 'The Fleece' }).waitFor(); // the map has answered
  // one row each, as the group's places (with the group's names), not the map's copies as well
  const popUpRow = sheet.locator('button.item', { hasText: 'Pop-up Bar' });
  assert.equal(await popUpRow.count(), 1);
  assert.match(await popUpRow.innerText(), /Pop-up Bar[\s\S]*where you last logged/);
  const gardenRow = sheet.locator('button.item', { hasText: 'Garden Party' });
  assert.equal(await gardenRow.count(), 1);
  assert.match(await gardenRow.innerText(), /used 1×/);
  assert.doesNotMatch(await gardenRow.innerText(), /The Garden Party/);
  await popUpRow.click();
  await other.getByRole('button', { name: 'Save', exact: true }).click();
  await expectToast(other, /logged/i);
  await noPending(other);

  // the Pop-up Bar now has the map's link, position and address; the Garden Party, not picked, is as it was
  const after = await venues();
  assert.equal(after.length, 2, JSON.stringify(after)); // no second Pop-up Bar
  const [gardenAfter, popUpAfter] = after;
  assert.deepEqual(popUpAfter, { name: 'Pop-up Bar', osm_type: 'node', osm_id: 3101, lat: 53.82337, address: 'Kirkstall Road, Leeds' });
  assert.deepEqual(gardenAfter, garden);
  const [last] = await q(`select v.name from public.logs l join public.venues v on v.id = l.venue_id order by l.created_at desc limit 1`);
  assert.equal(last?.name, 'Pop-up Bar');

  await context.setGeolocation({ ...HERE, accuracy: 20 });
  await context.unroute(/overpass/);
  await context.route(/overpass/, (route) => route.fulfill(json(OSM)));
});

await step('on Android the camera opens inside the app: its photo is saved with the log, and the camera is off as soon as it closes', async () => {
  const page = A.page;
  await nav(page, '#/');
  await openLog(page);
  // keep hold of every camera stream the app opens, to check each one is stopped
  await page.evaluate(() => {
    const media = navigator.mediaDevices;
    const open = media.getUserMedia.bind(media);
    window.__streams = [];
    media.getUserMedia = async (c) => {
      const s = await open(c);
      window.__streams.push(s);
      return s;
    };
  });
  const allStopped = () => page.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));
  const live = () => page.waitForFunction(() => document.querySelector('.camera video')?.videoWidth > 0);
  const camera = page.getByRole('dialog', { name: 'Camera' });

  // Cancel: nothing taken, camera off
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  await live();
  await camera.getByRole('button', { name: 'Cancel' }).click();
  await camera.waitFor({ state: 'detached' });
  assert.ok(await allStopped(), 'camera off after Cancel');
  assert.equal(await page.getByRole('img', { name: 'Your beer' }).count(), 0);

  // take the photo
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  await live();
  await camera.getByRole('button', { name: 'Take the photo' }).click();
  await camera.waitFor({ state: 'detached' });
  await page.getByRole('img', { name: 'Your beer' }).waitFor();
  assert.ok(await allStopped(), 'camera off once the photo is taken');
  assert.equal(await page.evaluate(() => window.__streams.length), 2);

  const [{ n: before }] = await q(`select count(*)::int n from public.logs where photo_path is not null and thumb_path is not null`);
  const uploads = fake.stats.uploads;
  await page.getByLabel('Search beers').fill('kernel table');
  await page.getByRole('button', { name: /Table Beer/ }).first().click();
  await pickRating(page, 7);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await eventually(`select count(*)::int n from public.logs where photo_path is not null and thumb_path is not null and photo_path <> 'pending'`, [{ n: before + 1 }]);
  await noPending(page);
  assert.equal(fake.stats.uploads, uploads + 2, 'photo + thumbnail uploaded');
});

await step('the barcode button uses the same camera; “Camera app”, and a camera the phone won’t share, hand over to the camera app', async () => {
  const page = A.page;
  await nav(page, '#/');
  await openLog(page);
  const camera = page.getByRole('dialog', { name: 'Camera' });

  await page.getByRole('button', { name: 'Scan a barcode' }).click();
  await camera.getByText('Get close, with the barcode flat and sharp.').waitFor();
  let chooser = page.waitForEvent('filechooser');
  await camera.getByRole('button', { name: 'Camera app' }).click();
  assert.equal(await (await chooser).element().evaluate((el) => el.hasAttribute('data-barcode')), true);
  await camera.waitFor({ state: 'detached' });

  // the camera is blocked: say why, keep the shutter off, offer the camera app
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  await camera.getByText('The camera is blocked for this app. Allow it in the browser’s site settings, or use the camera app.').waitFor();
  assert.equal(await camera.getByRole('button', { name: 'Take the photo' }).isDisabled(), true);
  chooser = page.waitForEvent('filechooser');
  await camera.getByRole('button', { name: 'Camera app' }).click();
  const input = (await chooser).element();
  assert.equal(await input.evaluate((el) => el.getAttribute('capture')), 'environment');
  assert.equal(await input.evaluate((el) => el.hasAttribute('data-barcode')), false);
  await camera.waitFor({ state: 'detached' });
  await page.reload(); // the phone's own camera again
});

// last, because it adds logs on earlier days that no step above expects
await step('the map draws a pub crawl as nights out, and replays the season day by day', async () => {
  const [me] = await q(`select id from public.profiles where display_name = 'Jamie'`);
  const [beer] = await q(`select id from public.beers order by name limit 1`);
  // a weekend away, far from every other place, so its area holds only these
  const pub = async (name, lat, lng, street) =>
    (await q(`insert into public.venues (name, kind, lat, lng, address) values ($1, 'pub', $2, $3, $4) returning id`, [name, lat, lng, `${street}, Edinburgh`]))[0].id;
  const bow = await pub('The Bow Bar', 55.9486, -3.1937, 'Victoria Street');
  const sandy = await pub('Sandy Bell’s', 55.9459, -3.1906, 'Forrest Road');
  const abbotsford = await pub('The Abbotsford', 55.9535, -3.1923, 'Rose Street');
  const ago = (days, hour) => {
    const d = new Date(Date.now() - days * 86_400_000);
    d.setUTCHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  for (const [venue, at] of [
    [bow, ago(3, 18)],
    [sandy, ago(3, 19)],
    [abbotsford, ago(3, 21)],
    [sandy, ago(2, 19)],
    [bow, ago(2, 20)],
  ]) {
    await q(`insert into public.logs (id, user_id, beer_id, venue_id, drunk_at, rating, volume_ml) values (gen_random_uuid(), $1, $2, $3, $4, 7, 568)`, [me.id, beer.id, venue, at]);
  }
  await A.page.goto(`${site.url}/#/stats`);
  await A.page.reload();
  await A.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Map', exact: true }).click();
  const chart = A.page.locator('.constellation');
  const areas = A.page.getByRole('group', { name: 'Area' });
  const stars = (n) => A.page.waitForFunction((k) => document.querySelectorAll('.star-layer svg .star').length === k, n);
  await areas.getByRole('button', { name: 'Edinburgh' }).click();
  await areas.locator('button[aria-pressed="true"]', { hasText: 'Edinburgh' }).waitFor();
  // only what's in view is drawn: Edinburgh's three, not the places hundreds of miles away
  await stars(3);
  const view = A.page.getByRole('group', { name: 'Show the pints as' });
  await view.getByRole('button', { name: 'Nights out' }).click();
  // The Bow Bar – Sandy Bell’s was walked on both nights; Sandy Bell’s – The Abbotsford on one. (Two days
  // ago also has the beer logged in York by an earlier step: a night's stops elsewhere don't stop it counting here.)
  await A.page.waitForFunction(() => document.querySelectorAll('.star-layer svg .walk').length === 2);
  await A.page.getByText('2 nights out at two or more places in Edinburgh. The longest: 3 places on').waitFor();
  await A.page.getByText(/Most walked: (The Bow Bar – Sandy Bell’s|Sandy Bell’s – The Bow Bar), 2 nights\./).waitFor();
  await chart.locator('svg .hit-line').first().dispatchEvent('click');
  assert.match(await chart.locator('.tooltip').innerText(), /2\s*nights out/);
  // the replay starts on the first day and ends with everything back
  await view.getByRole('button', { name: 'Stars' }).click();
  await A.page.getByRole('button', { name: 'Replay the season' }).click();
  await chart.locator('.replay-date').waitFor();
  const [day, sofar] = await chart.locator('.replay-date text').allTextContents();
  assert.match(day, /^\w{3} \d{1,2} \w{3}$/);
  assert.match(sofar, /^\d+(\.\d)? pints? so far$/);
  await A.page.getByRole('button', { name: 'Stop' }).waitFor();
  await chart.locator('.replay-date').waitFor({ state: 'detached', timeout: 15_000 });
  await A.page.getByRole('button', { name: 'Replay the season' }).waitFor();
  await stars(3);
  // every area as one star, labelled; tapping one offers to zoom in to it
  await areas.getByRole('button', { name: 'All of them' }).click();
  await A.page.getByText(/^Zoomed out, each star is a whole area/).waitFor();
  await areas.locator('button[aria-pressed="true"]', { hasText: 'All of them' }).waitFor();
  await stars((await areas.getByRole('button').count()) - 1);
  await chart.locator('svg .star-label', { hasText: 'Edinburgh · 5 pints' }).waitFor();
  await chart.locator('svg .hit[data-star="Edinburgh"]').dispatchEvent('click');
  await A.page.getByRole('button', { name: 'Zoom in to Edinburgh' }).click();
  await areas.locator('button[aria-pressed="true"]', { hasText: 'Edinburgh' }).waitFor();
  await stars(3);
});

await step('from the start until the first log, Stats and the map say nothing’s been logged yet, not that it hasn’t started', async () => {
  const [was] = await q(`select starts_at, ends_at from public.settings`);
  // the start moves to just after the last log: the challenge has begun, and nothing is in it yet
  await q(`update public.settings set starts_at = (select max(drunk_at) from public.logs) + interval '1 second'`);
  assert.deepEqual(await q(`select starts_at < now() as begun from public.settings`), [{ begun: true }]);
  // Home shows the challenge once the phone has the new start; Stats, opened after that, starts on the challenge
  await A.page.goto(`${site.url}/#/`);
  await A.page.reload();
  await A.page.getByText('Different beers between you').waitFor();
  await A.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stats', exact: true }).click();
  await A.page.getByRole('button', { name: 'The challenge', pressed: true }).waitFor();
  await A.page.getByText('Nothing logged yet', { exact: true }).waitFor();
  await A.page.getByText(/^Counting started \d{1,2} [A-Z][a-z]+\.$/).waitFor();
  assert.equal(await A.page.getByText('The challenge hasn’t started yet').count(), 0);
  if (SHOTS) await A.page.screenshot({ path: shot('stats-started-empty.png'), style: QUIET });
  await A.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Map', exact: true }).click();
  await A.page.getByRole('heading', { name: 'Map' }).waitFor();
  await A.page.getByRole('button', { name: 'The challenge', pressed: true }).waitFor();
  await A.page.getByText('Nothing logged yet', { exact: true }).waitFor();
  // and back to the practice run
  await q(`update public.settings set starts_at = $1, ends_at = $2`, [was.starts_at, was.ends_at]);
  await A.page.goto(`${site.url}/#/`);
  await A.page.reload();
  await A.page.getByText(/^Practice run · the count starts/).waitFor();
});

await step('the page itself never scrolls, only each screen in its frame, so the tab bar stays at the bottom, after typing too', async () => {
  const { page } = A;
  const frame = page.locator('main.app');
  const bar = page.getByRole('navigation', { name: 'Main' });
  const barAtBottom = () => page.evaluate(() => Math.abs(document.querySelector('nav.nav').getBoundingClientRect().bottom - innerHeight) <= 1);
  // typing opens the keyboard on a phone; on iOS 26 that set a bar fixed to the bottom loose (WebKit bug 297779)
  await page.goto(`${site.url}/#/beers`);
  await page.getByLabel('Search beers').fill('pale');
  await page.getByLabel('Search beers').blur();
  await page.getByLabel('Search beers').fill('');
  await bar.getByRole('link', { name: 'Home', exact: true }).click();
  await page.locator('.hero-figure').waitFor();
  assert.ok(await frame.evaluate((el) => el.scrollHeight > el.clientHeight + 100), 'Home should be longer than the screen');
  // a finger swipes up the middle of the screen: the screen scrolls in its frame, the page doesn't
  const finger = await A.context.newCDPSession(page);
  const { width, height } = page.viewportSize();
  const at = (y) => [{ x: width / 2, y }];
  await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(height * 0.75) });
  for (let i = 1; i <= 20; i++) await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(height * 0.75 - i * 15) });
  await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await finger.detach();
  await page.waitForTimeout(300);
  assert.ok((await frame.evaluate((el) => el.scrollTop)) > 100, 'a finger didn’t scroll the screen');
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.ok(await barAtBottom(), 'the tab bar left the bottom of the screen');
  // there's no page to scroll
  await page.evaluate(() => window.scrollTo(0, 400));
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1));
  // each screen starts at the top, and a sheet holds the screen behind it still
  await bar.getByRole('link', { name: 'Beers', exact: true }).click();
  await page.getByRole('heading', { name: 'Beers' }).waitFor();
  assert.equal(await frame.evaluate((el) => el.scrollTop), 0);
  await page.getByRole('link', { name: 'Log a beer' }).click();
  await page.getByRole('button', { name: 'How we rate' }).click();
  await page.getByRole('dialog', { name: 'How we rate' }).waitFor();
  assert.equal(await frame.evaluate((el) => getComputedStyle(el).overflowY), 'hidden');
  await page.getByRole('dialog', { name: 'How we rate' }).getByRole('button', { name: 'Close' }).click();
  assert.equal(await frame.evaluate((el) => getComputedStyle(el).overflowY), 'auto');
  await page.getByRole('button', { name: 'Close' }).first().click();
});

if (SHOTS) await screenshots();

await browser.close();
await site.close();
await fake.close();
console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);

// ------------------------------------------------------------------ screenshots

async function screenshots() {
  const out = join(root, 'tests', 'e2e', 'shots');
  mkdirSync(out, { recursive: true });
  await seedMonth();
  for (const [name, theme] of [
    ['light', 'light'],
    ['dark', 'dark'],
  ]) {
    await A.page.evaluate((t) => localStorage.setItem('beer1000-theme', t), theme);
    await A.page.goto(`${site.url}/#/`);
    await A.page.reload();
    await A.page.waitForFunction(() => [...document.querySelectorAll('.thumb img')].filter((i) => i.complete && i.naturalWidth).length >= 3, null, { timeout: 15_000 });
    await A.page.screenshot({ path: join(out, `home-${name}.png`) });
    await A.page.goto(`${site.url}/#/stats`);
    await A.page.getByRole('heading', { name: 'Different beers vs target' }).waitFor();
    await A.page.waitForTimeout(300);
    await A.page.screenshot({ path: join(out, `stats-${name}.png`), fullPage: true, style: OPEN });
    await A.page.goto(`${site.url}/#/map`);
    await A.page.locator('.star-layer svg .star').first().waitFor();
    await A.page.waitForFunction(() => document.querySelectorAll('.star-map img.leaflet-tile').length >= 4 && [...document.querySelectorAll('.star-map img.leaflet-tile')].every((t) => t.complete));
    await A.page.waitForTimeout(600);
    await A.page.screenshot({ path: join(out, `map-${name}.png`), style: QUIET });
    const view = A.page.getByRole('group', { name: 'Show the pints as' });
    for (const [label, file] of [
      ['Heat', 'heat'],
      ['Nights out', 'nights'],
    ]) {
      await view.getByRole('button', { name: label }).click();
      await A.page.waitForTimeout(300);
      await A.page.screenshot({ path: join(out, `map-${file}-${name}.png`), style: QUIET });
    }
    await view.getByRole('button', { name: 'Stars' }).click();
    await A.page.getByRole('button', { name: 'Replay the season' }).click();
    await A.page.waitForTimeout(2600);
    await A.page.screenshot({ path: join(out, `map-replay-${name}.png`), style: QUIET });
    await A.page.getByRole('button', { name: 'Stop' }).click();
    await A.page.getByRole('button', { name: 'Hide the streets' }).click();
    await A.page.waitForTimeout(300);
    await A.page.screenshot({ path: join(out, `map-sky-${name}.png`), style: QUIET });
    await A.page.getByRole('button', { name: 'Show the streets' }).click();
    await A.page.getByRole('group', { name: 'Area' }).getByRole('button', { name: 'All of them' }).click();
    await A.page.waitForTimeout(800);
    await A.page.waitForFunction(() => [...document.querySelectorAll('.star-map img.leaflet-tile')].every((t) => t.complete));
    await A.page.screenshot({ path: join(out, `map-all-${name}.png`), style: QUIET });
  }
  await A.page.evaluate(() => localStorage.setItem('beer1000-theme', 'light'));
  await A.page.goto(`${site.url}/#/log`);
  await A.page.reload();
  await photo(A.page, 28);
  await A.page.getByLabel('Search beers').fill('stingo');
  await A.page.getByRole('button', { name: /Yorkshire Stingo/ }).click();
  await pickRating(A.page, 9);
  await A.page.getByRole('button', { name: /The Crown/ }).waitFor();
  await A.page.screenshot({ path: join(out, 'log-light.png'), fullPage: true, style: OPEN });
  await A.page.getByRole('button', { name: 'How we rate' }).click();
  await A.page.waitForTimeout(300);
  await A.page.screenshot({ path: join(out, 'rating-guide.png'), style: QUIET });
  await A.page.getByRole('dialog', { name: 'How we rate' }).getByRole('button', { name: 'Close' }).click();
  // the camera inside the app (Chromium's fake camera), then the same with the camera blocked
  const camera = A.page.getByRole('dialog', { name: 'Camera' });
  await A.page.getByRole('button', { name: 'Retake' }).click();
  await A.page.waitForFunction(() => document.querySelector('.camera video')?.videoWidth > 0);
  await A.page.waitForTimeout(300);
  await A.page.screenshot({ path: join(out, 'camera.png') });
  await camera.getByRole('button', { name: 'Cancel' }).click();
  await A.page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await A.page.getByRole('button', { name: 'Retake' }).click();
  await camera.getByText(/The camera is blocked/).waitFor();
  await A.page.screenshot({ path: join(out, 'camera-blocked.png') });
  await camera.getByRole('button', { name: 'Cancel' }).click();
  console.log(`  screenshots in ${out}`);
}

/** A month of believable logs for three people, so the charts have something to show. */
async function seedMonth() {
  const people = await q(`select id, display_name from public.profiles order by colour_slot`);
  const crown = (await q(`select id from public.venues where name = 'The Crown'`))[0].id;
  const add = async ([name, kind, lat, lng, address]) =>
    (await q(`insert into public.venues (name, kind, lat, lng, address) values ($1, $2, $3, $4, $5) returning id`, [name, kind, lat, lng, address]))[0].id;
  // home is Sheffield: a few locals, plenty of places tried once or twice (the number is how often it's picked)
  const locals = [];
  for (const [weight, ...v] of [
    [9, 'The York', 'pub', 53.3808, -1.4985, 'Fulwood Road, Sheffield'],
    [6, 'The Fat Cat', 'pub', 53.3891, -1.4728, 'Alma Street, Sheffield'],
    [6, 'Kelham Island Tavern', 'pub', 53.3893, -1.471, 'Russell Street, Sheffield'],
    [5, 'Sheffield Tap', 'bar', 53.3781, -1.4625, 'Sheaf Street, Sheffield'],
    [4, 'The Rutland Arms', 'pub', 53.3767, -1.4666, 'Brown Street, Sheffield'],
    [4, 'The Fox and Duck', 'pub', 53.381, -1.4992, 'Fulwood Road, Sheffield'],
    [3, 'Shakespeare’s', 'pub', 53.3866, -1.4714, 'Gibraltar Street, Sheffield'],
    [2, 'The Grapes', 'pub', 53.3818, -1.4741, 'Trippet Lane, Sheffield'],
    [2, 'The Red Deer', 'pub', 53.38, -1.478, 'Pitt Street, Sheffield'],
    [2, 'The Bath Hotel', 'pub', 53.3793, -1.48, 'Victoria Street, Sheffield'],
    [2, 'The Wellington', 'pub', 53.3871, -1.4767, 'Henry Street, Sheffield'],
    [2, 'The Gardeners Rest', 'pub', 53.3949, -1.4757, 'Neepsend Lane, Sheffield'],
    [2, 'The Closed Shop', 'pub', 53.3866, -1.4955, 'Commonside, Sheffield'],
    [2, 'The Broadfield', 'pub', 53.362, -1.485, 'Abbeydale Road, Sheffield'],
    [1, 'The Harlequin', 'pub', 53.387, -1.465, 'Nursery Street, Sheffield'],
    [1, 'The Sheaf View', 'pub', 53.3594, -1.472, 'Gleadless Road, Sheffield'],
    [1, 'The Princess Royal', 'pub', 53.387, -1.505, 'Slinn Street, Sheffield'],
    [1, 'The Ranmoor Inn', 'pub', 53.3742, -1.518, 'Fulwood Road, Sheffield'],
    [1, 'Two Thirds Beer Co', 'bar', 53.3698, -1.4974, 'Sharrow Vale Road, Sheffield'],
    [1, 'The Old Queen’s Head', 'pub', 53.3794, -1.4636, 'Pond Hill, Sheffield'],
  ]) {
    const id = await add(v);
    for (let i = 0; i < weight; i++) locals.push(id);
  }
  // and three trips away: a day in Leeds, a weekend in Brussels, a Saturday in Manchester
  const leeds = [crown];
  for (const v of [
    ['North Bar', 'bar', 53.8007, -1.5492, 'New Briggate, Leeds'],
    ['Whitelocks', 'pub', 53.7975, -1.5428, 'Turk’s Head Yard, Leeds'],
    ['Northern Monk Refectory', 'brewery', 53.7924, -1.5545, 'Marshall Street, Leeds'],
    ['The Grove', 'pub', 53.7926, -1.5491, 'Back Row, Leeds'],
  ]) {
    leeds.push(await add(v));
  }
  const brussels = [];
  for (const v of [
    ['Delirium Café', 'bar', 50.8486, 4.3537, 'Impasse de la Fidélité, Brussels'],
    ['Moeder Lambic Fontainas', 'bar', 50.8457, 4.3463, 'Place Fontainas, Brussels'],
    ['À la Mort Subite', 'pub', 50.8481, 4.3567, 'Rue Montagne-aux-Herbes-Potagères, Brussels'],
    ['Cantillon', 'brewery', 50.8357, 4.336, 'Rue Gheude, Brussels'],
  ]) {
    brussels.push(await add(v));
  }
  const manchester = [await add(['Port Street Beer House', 'bar', 53.483, -2.2335, 'Port Street, Manchester'])];
  const trips = { '2026-11-21': leeds, '2026-12-04': brussels, '2026-12-05': brussels, '2026-12-06': brussels, '2026-12-12': manchester };
  // one Home each: reuse theirs if a step already logged at Home
  const home =
    (await q(`select id from public.venues where kind = 'home' and created_by = $1`, [people[0].id]))[0]?.id ??
    (await q(`insert into public.venues (name, kind, created_by) values ('Home', 'home', $1) returning id`, [people[0].id]))[0].id;
  // a few real photos, reused
  const paths = [];
  for (let i = 0; i < 6; i++) {
    const bytes = Buffer.from(await makeJpeg(A.page, [35, 20, 48, 12, 0, 28][i]));
    const p = `${people[0].id}/seed-${i}.jpg`;
    fake.files.set(`photos/${p}`, { body: bytes, type: 'image/jpeg' });
    await q(`insert into storage.objects (bucket_id, name, owner) values ('photos', $1, $2)`, [p, people[0].id]);
    paths.push(p);
  }
  const breweries = ['Kirkstall', 'Northern Monk', 'Vocation', 'Thornbridge', 'Wylam', 'Cloudwater', 'Timothy Taylor', 'Saltaire', 'Magic Rock', 'Buxton', 'Verdant', 'Track', 'Siren', 'Burning Sky', 'Polly’s'];
  const styles = ['Pale Ale', 'IPA', 'Best Bitter', 'Stout', 'Hazy IPA', 'Pilsner', 'Porter', 'Golden Ale', 'Sour', 'Double IPA', 'Mild', 'Saison'];
  const words = ['Hop', 'Moon', 'Mill', 'Dark', 'Citra', 'Gold', 'Stone', 'River', 'Black', 'Haze', 'Wild', 'Fog', 'Iron', 'Sun', 'Velvet'];
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
  const beers = [];
  for (let i = 0; i < 70; i++) {
    const style = pick(styles);
    const abv = Math.round((style.includes('Double') ? 8 : style === 'Mild' ? 3.4 : 3.8 + rnd() * 3) * 10) / 10;
    const r = await q(`insert into public.beers (name, brewery, style, abv) values ($1, $2, $3, $4) on conflict do nothing returning id`, [
      `${pick(words)} ${pick(words)} ${i}`,
      pick(breweries),
      style,
      abv,
    ]);
    if (r[0]) beers.push(r[0].id);
  }
  // challenge started 1 Nov 2026 for these pictures
  await q(`update public.settings set starts_at = '2026-11-01T00:00:00Z', ends_at = '2027-11-01T00:00:00Z'`);
  const start = Date.parse('2026-11-01T00:00:00Z');
  const now = Date.now();
  for (let d = 0; start + d * 86_400_000 < now; d++) {
    const day = new Date(start + d * 86_400_000);
    const dow = (day.getUTCDay() + 6) % 7;
    const trip = trips[day.toISOString().slice(0, 10)];
    const sessions = trip ? 3 : dow >= 4 ? 2 + (rnd() < 0.4 ? 1 : 0) : rnd() < 0.35 ? 1 : 0;
    for (let s = 0; s < sessions; s++) {
      const who = trip ? people : people.filter(() => rnd() < 0.7);
      const venue = pick(trip ?? locals);
      // one session after another, so a night out moves from pub to pub
      const hour = (dow >= 5 ? 13 : 18) + s * 3 + Math.floor(rnd() * 2);
      for (const p of who) {
        const n = 1 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          const at = new Date(day.getTime() + (hour + k) * 3_600_000 + Math.floor(rnd() * 50) * 60_000);
          if (at.getTime() > now) continue;
          const useHome = !trip && rnd() < 0.08 && p.id === people[0].id;
          const noPlace = !useHome && rnd() < 0.03;
          await q(
            `insert into public.logs (id, user_id, beer_id, venue_id, drunk_at, rating, volume_ml, serve, price_pence, photo_path, thumb_path)
             values (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
            [
              p.id,
              rnd() < 0.8 ? pick(beers) : beers[Math.floor(rnd() * 8)],
              useHome ? home : noPlace ? null : venue,
              at.toISOString(),
              Math.max(1, Math.min(10, Math.round(5 + rnd() * 4 + (rnd() < 0.15 ? -3 : 0)))),
              pick([568, 568, 568, 284, 189, 330, 440]),
              pick(['cask', 'keg', 'keg', 'can']),
              rnd() < 0.6 ? 400 + Math.floor(rnd() * 350) : null,
              rnd() < 0.93 ? pick(paths) : null,
            ],
          );
        }
      }
    }
  }
}
