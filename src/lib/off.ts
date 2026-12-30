// Beer details from Open Food Facts (openfoodfacts.org), the open database of
// food and drink products, licensed ODbL. The phone asks it directly: a
// barcode lookup, or a text search when someone taps "Search Open Food
// Facts". It allows about 10 searches and 15 product lookups a minute per
// phone, so searches happen on a tap, never as you type.
//
// Its data is typed in by volunteers and shops, so names carry sizes, brands
// and ABVs ("Beavertown Neck Oil 4 x 330ml"). `offToBeer` turns a product
// into a beer as the app stores it; the person checks it before using it.
import { beerKey, breweryKey, normText } from './normalize';

export const OFF_BASE = 'https://world.openfoodfacts.org';
const FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'generic_name',
  'generic_name_en',
  'brands',
  'categories_tags',
  'countries_tags',
  'nutriments',
  'quantity',
].join(',');

export interface OffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  generic_name_en?: string;
  brands?: string;
  categories_tags?: string[];
  countries_tags?: string[];
  nutriments?: Record<string, unknown>;
  quantity?: string;
}

/** A beer worked out from an Open Food Facts product, ready to prefill the new-beer form. */
export interface FoundBeer {
  name: string;
  brewery: string;
  style: string | null;
  abv: number | null;
  /** the barcode, if the product has one */
  code: string | null;
  /** sold in the UK, as far as Open Food Facts knows */
  uk: boolean;
  /** Open Food Facts files it under something that isn't a drink (a scanned packet of crisps) */
  notDrink?: boolean;
}

// ---------------------------------------------------------------- cleaning

const ACRONYMS = new Set(['ipa', 'dipa', 'tipa', 'iipa', 'neipa', 'apa', 'xpa', 'esb', 'ipl', 'ddh', 'tdh', 'dh', 'nz', 'uk', 'us', 'usa', 'ba']);

/** "PUNK IPA" → "Punk IPA". Mixed-case text is left as it is. */
export function tidyCase(s: string): string {
  if (s !== s.toUpperCase() || s === s.toLowerCase()) return s;
  return s
    .toLowerCase()
    .replace(/[a-z0-9’'.]+/g, (w) => (ACRONYMS.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
}

// Sizes, pack counts and containers: "4 x 330ml", "500 ml", "(6 pack)", "Can"
const SIZE = /\b\d+\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:ml|cl|l)\b|\b\d+(?:[.,]\d+)?\s*(?:ml|cl|l|ltr|litres?|liters?|fl\.? ?oz)\b/gi;
const PACK = /\b(?:\d+\s*)?(?:pack|pk|multipack)\b|\b\d+\s*(?:cans?|bottles?)\b/gi;
const CONTAINER_AT_END = /[\s\-–,(]*\b(?:cans?|bottles?|bottled|canned|keg|draught can)\b[\s)]*$/i;
const ABV_TEXT = /\b(?:abv|alc\.?|alcohol)?\s*\d{1,2}(?:[.,]\d{1,2})?\s*%\s*(?:abv|vol\.?|alc\.?)?/gi;
// Names that are only a kind of beer, so the brand stays in front: "Guinness Draught", "Carling Lager".
const GENERIC = new Set(
  [
    'draught', 'draft', 'lager', 'ale', 'beer', 'ipa', 'stout', 'porter', 'bitter', 'cider', 'pilsner', 'pils', 'original',
    'extra stout', 'pale ale', 'premium lager', 'special', 'export', 'gold', 'light', 'zero', 'alcohol free', 'blonde',
    'session ipa', 'india pale ale', 'best bitter', 'mild', 'wheat beer', 'craft lager', 'pale', 'dark', 'red', 'amber',
  ].map(normText),
);

/** The product's name as a beer's name: no sizes, ABV, containers, or the brewery in front. */
export function cleanName(raw: string, brewery: string): string {
  let s = raw.replace(SIZE, ' ').replace(PACK, ' ').replace(ABV_TEXT, ' ');
  s = s.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 2; i++) s = s.replace(CONTAINER_AT_END, '').trim();
  s = s.replace(/^[\s\-–,:|]+|[\s\-–,:|]+$/g, '').trim();
  // "Beavertown Neck Oil" → "Neck Oil", unless what's left is only a kind of beer
  const bk = normText(brewery) ? breweryKey(brewery) : '';
  if (bk) {
    const words = s.split(/\s+/);
    for (let n = words.length - 1; n >= 1; n--) {
      const front = words.slice(0, n).join(' ');
      if (normText(front) && breweryKey(front) === bk) {
        const rest = words.slice(n).join(' ').replace(/^[\s\-–,:|]+/, '');
        if (rest && !GENERIC.has(normText(rest))) s = rest;
        break;
      }
    }
  }
  return tidyCase(s);
}

/** The first brand is usually the brewery: "BrewDog, BrewDog PLC" → "BrewDog". */
export function brandToBrewery(brands: string | undefined): string {
  const first = (brands ?? '')
    .split(',')
    .map((b) => b.trim())
    .find(Boolean);
  return first ? tidyCase(first) : '';
}

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** ABV from the nutrition table, else from "4.3%" in the name. Nonsense → null. */
export function offAbv(p: OffProduct): number | null {
  const n = p.nutriments ?? {};
  for (const v of [n.alcohol_100g, n.alcohol, n.alcohol_value, n.alcohol_serving]) {
    const a = num(v);
    if (a != null && a >= 0 && a <= 20) return Math.round(a * 10) / 10;
  }
  for (const text of [p.product_name, p.product_name_en, p.generic_name, p.generic_name_en, p.quantity]) {
    const m = text?.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%/);
    const a = m ? num(m[1]) : null;
    if (a != null && a >= 0 && a <= 20) return Math.round(a * 10) / 10;
  }
  return null;
}

// Most specific first: “hazy double IPA” before “double IPA” and “hazy IPA”,
// “Belgian pale ale” before “pale ale”, “Flanders red ale” before “red ale”.
// Matched against the name, then the categories ("en:india-pale-ales" → "india pale ales").
const STYLE_RULES: Array<[RegExp, string]> = [
  [/\b(perry|perries|poire)\b/, 'Perry'],
  [/\b(fruit|flavoured|flavored) ciders?\b/, 'Fruit Cider'],
  [/\b(ciders?|cidre)\b/, 'Cider'],
  // pale stouts first: a white stout is brewed to taste of coffee or chocolate
  [/\b(white|golden|blonde?|pale) stouts?\b/, 'White Stout'],
  [/\b(barrel aged|bourbon barrel|ba) (russian )?(imperial )?stouts?\b/, 'Barrel-Aged Stout'],
  [/\bpastry stouts?\b/, 'Pastry Stout'],
  [/\b(coffee|espresso) stouts?\b/, 'Coffee Stout'],
  [/\b(chocolate|choc|cocoa|cacao) stouts?\b/, 'Chocolate Stout'],
  [/\b(russian )?imperial stouts?\b/, 'Imperial Stout'],
  [/\b(milk|sweet|lactose) stouts?\b/, 'Milk Stout'],
  [/\boatmeal stouts?\b/, 'Oatmeal Stout'],
  [/\boyster stouts?\b/, 'Oyster Stout'],
  [/\b(foreign extra|export) stouts?\b/, 'Foreign Extra Stout'],
  [/\b(irish|dry|irish dry) stouts?\b/, 'Irish Stout'],
  [
    /\b(flavoured|flavored|vanilla|peanut butter|cherry|coconut|fruit|fruited|raspberry|caramel|toffee|maple|hazelnut|mint|honey) stouts?\b/,
    'Flavoured Stout',
  ],
  [/\bstouts?\b/, 'Stout'],
  [/\bbaltic porters?\b/, 'Baltic Porter'],
  [/\b(imperial|double) porters?\b/, 'Imperial Porter'],
  [/\b(flavoured|flavored|coffee|chocolate|choc|vanilla|plum|cherry|coconut|fruit|raspberry) porters?\b/, 'Flavoured Porter'],
  [/\bporters?\b/, 'Porter'],
  [
    /\b(hazy|new england|ne) (double|imperial) (ipas?|india pale ales?)\b|\b(double|imperial) (hazy|new england) (ipas?|india pale ales?)\b|\b(double|imperial) neipas?\b|\b(hazy|ne) (dipas?|iipas?)\b/,
    'Hazy Double IPA',
  ],
  [/\btriple (ipas?|india pale ales?)\b|\btipas?\b/, 'Triple IPA'],
  [/\b(double|imperial) (ipas?|india pale ales?)\b|\b(dipas?|iipas?)\b/, 'Double IPA'],
  [/\boat (cream )?(ipas?|india pale ales?|neipas?)\b/, 'Oat Cream IPA'],
  [/\b(fruited|fruit) (ipas?|india pale ales?|neipas?)\b/, 'Fruited IPA'],
  [/\b(new zealand|nz) (ipas?|india pale ales?)\b/, 'New Zealand IPA'],
  [/\bneipas?\b|\b(new england|hazy) (ipas?|india pale ales?)\b/, 'Hazy IPA'],
  [/\bsession (ipas?|india pale ales?)\b/, 'Session IPA'],
  [/\bwest coast (ipas?|india pale ales?)\b/, 'West Coast IPA'],
  [/\benglish (ipas?|india pale ales?)\b/, 'English IPA'],
  [/\bcold (ipas?|india pale ales?)\b/, 'Cold IPA'],
  [/\bblack (ipas?|india pale ales?)\b|\bcascadian dark ales?\b/, 'Black IPA'],
  [/\bred (ipas?|india pale ales?)\b/, 'Red IPA'],
  [/\brye (ipas?|india pale ales?)\b|\bryepa\b/, 'Rye IPA'],
  [/\b(white|wheat) (ipas?|india pale ales?)\b/, 'White IPA'],
  [/\bbelgian (style )?(ipas?|india pale ales?)\b/, 'Belgian IPA'],
  [/\bbrut (ipas?|india pale ales?)\b/, 'Brut IPA'],
  [/\b(milkshake|lactose) (ipas?|india pale ales?)\b/, 'Milkshake IPA'],
  [/\bsour (ipas?|india pale ales?)\b/, 'Sour IPA'],
  [/\b(india pale lagers?|ipl)\b/, 'India Pale Lager'],
  [/\b(ipas?|india pale ales?)\b/, 'IPA'],
  [/\b(hazy|new england) pale(?! lager)( ales?)?\b/, 'Hazy Pale Ale'],
  [/\b(extra pale ales?|xpa)\b/, 'Extra Pale Ale'],
  [/\bbelgian pale ales?\b/, 'Belgian Pale Ale'],
  [/\b(pale ales?|apa)\b/, 'Pale Ale'],
  [/\btable beers?\b/, 'Table Beer'],
  // before “golden ale” and “dark lager”
  [/\bbelgian (golden strong|strong golden)( ales?)?\b|\b(golden strong|strong golden) ales?\b/, 'Belgian Golden Strong'],
  [/\bbelgian (dark strong|strong dark)( ales?)?\b|\b(dark strong|strong dark) ales?\b/, 'Belgian Dark Strong'],
  [/\b(altbiers?|alt|sticke)\b/, 'Altbier'],
  [/\bbest bitter\b/, 'Best Bitter'],
  [/\b(esb|extra special bitter)\b/, 'ESB'],
  [/\bbitters?\b/, 'Bitter'],
  [/\bgolden ales?\b|\bsummer ales?\b/, 'Golden Ale'],
  // before “red ale” and “brown ale”
  [/\b(flanders|flemish) red( ales?)?\b/, 'Flanders Red'],
  [/\b(oud bruin|flanders brown( ales?)?)\b/, 'Oud Bruin'],
  [/\bmild\b/, 'Mild'],
  [/\bbrown ales?\b/, 'Brown Ale'],
  [/\bamber (ales?|beers?)\b/, 'Amber Ale'],
  [/\b(red ales?|irish red)\b/, 'Red Ale'],
  [/\bwinter (warmers?|ales?)\b/, 'Winter Warmer'],
  [/\bold ales?\b/, 'Old Ale'],
  [/\bscottish (ales?|export)\b/, 'Scottish Ale'],
  [/\b(scotch ales?|wee heavy)\b/, 'Scotch Ale'],
  [/\bbarley ?wines?\b/, 'Barley Wine'],
  // before “weizen” on its own
  [/\b(weizenbock|weizen bock|weizen doppelbock|weizendoppelbock)\b/, 'Weizenbock'],
  [/\b(dunkelweizen|dunkel weizen|dunkelweisse|dunkles weissbier)\b|\b(hefeweizen|weissbier|weizen) dunkel\b/, 'Dunkelweizen'],
  [/\b(hefeweizen|hefe weizen|weissbier|weizen)\b/, 'Hefeweizen'],
  [/\b(witbier|wit|blanche|white beers?)\b/, 'Witbier'],
  [/\bwheat (beers?|ales?)\b/, 'Wheat Beer'],
  [/\bgose\b/, 'Gose'],
  [/\bberliner weisse\b/, 'Berliner Weisse'],
  [/\b(gueuze|geuze)\b/, 'Gueuze'],
  [/\b(fruit lambics?|kriek|framboise|frambozen)\b/, 'Fruit Lambic'],
  [/\blambics?\b/, 'Lambic'],
  [/\bwild ales?\b/, 'Wild Ale'],
  [/\b(smoothie|pastry) sours?\b|\bsmoothies?\b/, 'Smoothie Sour'],
  [/\b(fruited|fruit) sours?\b/, 'Fruited Sour'],
  [/\b(sours?|sour beers?)\b/, 'Sour'],
  [/\b(saisons?|farmhouse ales?)\b/, 'Saison'],
  [/\bbieres? de garde\b/, 'Bière de Garde'],
  [/\b(quadrupel|quad)\b/, 'Quadrupel'],
  [/\b(tripels?|trippel)\b/, 'Tripel'],
  [/\bdubbels?\b/, 'Dubbel'],
  [/\b(belgian strong|strong belgian)\b/, 'Belgian Strong'],
  [/\b(belgian blond|belgian blonde|abbey beers?)\b/, 'Belgian Blonde'],
  [/\bbelgian fruit( beers?)?\b/, 'Belgian Fruit Beer'],
  [/\bhoney\b/, 'Honey Beer'],
  [/\b(rauchbier|smoked beers?)\b/, 'Smoked Beer'],
  [/\bfruit beers?\b/, 'Fruit Beer'],
  [/\b(kellerbier|keller bier|zwickelbier|zwickel)\b/, 'Kellerbier'],
  [/\b(czech|bohemian) (pilsners?|pilsener|pils|pale lagers?|lagers?)\b|\bsvetly lezak\b/, 'Czech Pilsner'],
  [/\bgerman (style )?(pilsners?|pilsener|pils)\b/, 'German Pilsner'],
  [/\bitalian (style )?(pilsners?|pilsener|pils)\b/, 'Italian Pilsner'],
  [/\b(pilsners?|pilsener|pils)\b/, 'Pilsner'],
  [/\b(kolsch|koelsch)\b/, 'Kölsch'],
  [/\bhelles\b/, 'Helles'],
  [/\bvienna (style )?lagers?\b|\bamber lagers?\b/, 'Vienna Lager'],
  [/\b(festbier|oktoberfestbier|wiesn)\b/, 'Festbier'],
  [/\b(marzen|maerzen|oktoberfest)\b/, 'Märzen'],
  [/\bdoppelbock\b/, 'Doppelbock'],
  [/\b(eisbock|maibock|bock)\b/, 'Bock'],
  [/\b(schwarzbier|black lagers?)\b/, 'Schwarzbier'],
  [/\b(dunkel|dunkles)\b/, 'Dunkel'],
  [/\bdark lagers?\b/, 'Dark Lager'],
  [/\blagers?\b/, 'Lager'],
  // after the lagers: Open Food Facts files plenty of pale lagers under “blond beers” too
  [/\bblonde? (ales?|beers?)\b/, 'Blonde'],
];

/** Every style `guessStyle` can give (each must be one the app offers). */
export const GUESSABLE_STYLES = STYLE_RULES.map(([, style]) => style);

export function guessStyle(...texts: Array<string | undefined>): string | null {
  for (const text of texts) {
    const t = normText(text);
    if (!t) continue;
    for (const [re, style] of STYLE_RULES) if (re.test(t)) return style;
  }
  return null;
}

const BEERISH = /^en:(beers|ciders|perries|ales|lagers|stouts|porters|[a-z-]+-(beers|ciders|ales|lagers|stouts))$/;
const NOT_BEER = /^en:(wines|[a-z-]+-wines|spirits|[a-z-]+-spirits|liqueurs|whiskies|whiskeys|vodkas|gins|rums|brandies|cocktails|meads|hard-seltzers)$/;

/** Is this product a beer, cider or perry, as far as its categories say? */
export function isDrink(p: OffProduct): boolean {
  const tags = p.categories_tags ?? [];
  if (tags.some((t) => BEERISH.test(t))) return true;
  return tags.includes('en:alcoholic-beverages') && !tags.some((t) => NOT_BEER.test(t));
}

/**
 * An Open Food Facts product as a beer, or null if it has no usable name.
 * Search results need a brand too (a beer is a brewery + name); a scanned
 * barcode doesn't, and the person types the brewery in.
 */
export function offToBeer(p: OffProduct, needBrewery = true): FoundBeer | null {
  const brewery = brandToBrewery(p.brands);
  const raw = (p.product_name_en || p.product_name || p.generic_name_en || p.generic_name || '').trim();
  const name = cleanName(raw, brewery);
  if (!name || (needBrewery && !brewery)) return null;
  const tags = (p.categories_tags ?? [])
    .filter((t) => !/^en:(beers|ales|alcoholic-beverages|beverages|craft-beers)$/.test(t))
    .map((t) => t.replace(/^[a-z]{2}:/, '').replace(/-/g, ' '))
    .join(' | ');
  return {
    name,
    brewery,
    style: guessStyle(raw, p.generic_name_en || p.generic_name, tags),
    abv: offAbv(p),
    code: p.code && /^\d{8,14}$/.test(p.code) ? p.code : null,
    uk: (p.countries_tags ?? []).includes('en:united-kingdom'),
  };
}

/** Products as beers: one per brewery + name, UK ones first, the most complete kept. */
export function toBeers(products: OffProduct[]): FoundBeer[] {
  const best = new Map<string, FoundBeer>();
  const fullness = (b: FoundBeer) => (b.uk ? 4 : 0) + (b.abv != null ? 2 : 0) + (b.style ? 1 : 0);
  for (const p of products) {
    const b = offToBeer(p);
    if (!b) continue;
    const key = beerKey(b.brewery, b.name);
    const had = best.get(key);
    if (!had) {
      best.set(key, b);
      continue;
    }
    // the same beer in another size: keep the fuller record, filling its gaps from the other
    const [keep, other] = fullness(b) > fullness(had) ? [b, had] : [had, b];
    best.set(key, { ...keep, abv: keep.abv ?? other.abv, style: keep.style ?? other.style, code: keep.code ?? other.code, uk: keep.uk || other.uk });
  }
  return [...best.values()].sort((a, b) => Number(b.uk) - Number(a.uk));
}

// ---------------------------------------------------------------- asking

/** Open Food Facts didn't give an answer; the message is for people. */
export class OffError extends Error {}

export function offSearchUrl(query: string): string {
  const p = new URLSearchParams({
    search_terms: query.trim(),
    search_simple: '1',
    action: 'process',
    json: '1',
    page_size: '30',
    fields: FIELDS,
    tagtype_0: 'categories',
    tag_contains_0: 'contains',
    tag_0: 'alcoholic-beverages',
  });
  return `${OFF_BASE}/cgi/search.pl?${p}`;
}

export const offProductUrl = (code: string) => `${OFF_BASE}/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`;

async function getJson(url: string, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OffError('No signal: Open Food Facts needs the internet.');
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new OffError('Couldn’t reach Open Food Facts (no signal?).');
  }
  if (res.status === 429 || res.status === 503) throw new OffError('Open Food Facts is busy. Try again in a minute.');
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    if (res.ok) throw new OffError('Open Food Facts sent something unreadable.');
  }
  if (!res.ok && res.status !== 404) throw new OffError(`Open Food Facts answered with error ${res.status}.`);
  return { status: res.status, body };
}

// ---- searches: about 10 a minute per phone

const SEARCH_LOG = 'beer1000-off-searches';
const MAX_SEARCHES = 9; // a little under their limit, to leave room for retries

function readLog(now: number): number[] {
  try {
    const times = JSON.parse(localStorage.getItem(SEARCH_LOG) ?? '[]') as unknown;
    return Array.isArray(times) ? times.filter((t): t is number => typeof t === 'number' && now - t < 60_000) : [];
  } catch {
    return [];
  }
}

/** Seconds to wait before another search is allowed (0 = now). */
export function searchWait(now = Date.now()): number {
  const recent = readLog(now);
  if (recent.length < MAX_SEARCHES) return 0;
  return Math.ceil((Math.min(...recent) + 60_000 - now) / 1000);
}

const searchCache = new Map<string, FoundBeer[]>();

export async function searchOff(query: string, signal?: AbortSignal, now = Date.now()): Promise<FoundBeer[]> {
  const key = normText(query);
  const cached = searchCache.get(key);
  if (cached) return cached;
  const wait = searchWait(now);
  if (wait > 0) throw new OffError(`Open Food Facts allows about 10 searches a minute. Try again in ${wait} s.`);
  try {
    localStorage.setItem(SEARCH_LOG, JSON.stringify([...readLog(now), now]));
  } catch {
    /* private mode: no limit tracking */
  }
  const { body } = await getJson(offSearchUrl(query), signal);
  const products = (body as { products?: unknown } | null)?.products;
  if (!Array.isArray(products)) throw new OffError('Open Food Facts sent something unreadable.');
  const beers = toBeers((products as OffProduct[]).filter(isDrink));
  searchCache.set(key, beers);
  return beers;
}

// ---- barcodes: remembered on the phone, so a can scanned before works offline

const BARCODES = 'beer1000-barcodes';

function rememberedBarcodes(): Record<string, FoundBeer> {
  try {
    const v = JSON.parse(localStorage.getItem(BARCODES) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, FoundBeer>) : {};
  } catch {
    return {};
  }
}

export function rememberBarcode(code: string, beer: Omit<FoundBeer, 'code' | 'uk'>): void {
  try {
    const all = rememberedBarcodes();
    delete all[code];
    all[code] = { ...beer, code, uk: true };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 500))) delete all[k];
    localStorage.setItem(BARCODES, JSON.stringify(all));
  } catch {
    /* storage full or private mode: lookups still work online */
  }
}

/** The beer with this barcode: from this phone if seen before, else from Open Food Facts. null = not known. */
export async function lookupBarcode(code: string, signal?: AbortSignal): Promise<FoundBeer | null> {
  const known = rememberedBarcodes()[code];
  if (known) return known;
  let { status, body } = await getJson(offProductUrl(code), signal);
  const missing = (b: unknown) => status === 404 || !(b as { product?: unknown } | null)?.product || (b as { status?: number }).status === 0;
  // a 12-digit UPC-A is often filed as the 13-digit EAN with a leading 0
  if (missing(body) && code.length === 12) ({ status, body } = await getJson(offProductUrl(`0${code}`), signal));
  const b = body as { status?: number; product?: OffProduct } | null;
  if (missing(b) || !b?.product) return null;
  const beer = offToBeer({ ...b.product, code }, false);
  if (!beer) return null;
  const tags = b.product.categories_tags ?? [];
  return { ...beer, code, ...(tags.length && !isDrink(b.product) ? { notDrink: true } : {}) };
}

/** EAN-13, EAN-8 and UPC-A codes carry a check digit: a misread fails it. */
export function validBarcode(code: string): boolean {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop()!;
  let sum = 0;
  digits.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}
