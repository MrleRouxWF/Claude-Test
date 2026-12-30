import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expandUpcE } from '../../src/lib/barcode';
import {
  brandToBrewery,
  cleanName,
  GUESSABLE_STYLES,
  guessStyle,
  isDrink,
  lookupBarcode,
  OffError,
  offAbv,
  offToBeer,
  rememberBarcode,
  searchOff,
  searchWait,
  tidyCase,
  toBeers,
  validBarcode,
  type OffProduct,
} from '../../src/lib/off';
import { ALL_STYLES } from '../../src/lib/styles';

const BEER_TAGS = ['en:beverages', 'en:alcoholic-beverages', 'en:beers'];

describe('cleaning up Open Food Facts names', () => {
  it.each([
    ['Beavertown Neck Oil 4 x 330ml', 'Beavertown', 'Neck Oil'],
    ['Neck Oil Session IPA 330ml Can', 'Beavertown', 'Neck Oil Session IPA'],
    ['PUNK IPA 5.4% 330ML', 'BrewDog', 'Punk IPA'],
    ['Thornbridge - Jaipur IPA (500ml)', 'Thornbridge Brewery', 'Jaipur IPA'],
    ['Jaipur 5.9% ABV', 'Thornbridge', 'Jaipur'],
    ['Tribute Cornish Pale Ale 8 Pack', 'St Austell', 'Tribute Cornish Pale Ale'],
    ['Doom Bar Amber Ale 4 x 500 ml bottles', 'Sharp’s', 'Doom Bar Amber Ale'],
    ['London Pride 500ml bottle', 'Fuller’s', 'London Pride'],
  ])('%s (%s) → %s', (raw, brewery, name) => {
    expect(cleanName(raw, brewery)).toBe(name);
  });

  it('keeps the brand when the rest is only a kind of beer', () => {
    expect(cleanName('Guinness Draught 4x440ml', 'Guinness')).toBe('Guinness Draught');
    expect(cleanName('Carling Lager 18 x 440ml', 'Carling')).toBe('Carling Lager');
    expect(cleanName('Carling', 'Carling')).toBe('Carling');
  });

  it('fixes shouting but leaves mixed case alone', () => {
    expect(tidyCase('PUNK IPA')).toBe('Punk IPA');
    expect(tidyCase('DDH PALE')).toBe('DDH Pale');
    expect(tidyCase('Neck Oil')).toBe('Neck Oil');
    expect(tidyCase('BrewDog')).toBe('BrewDog');
    expect(tidyCase('1664')).toBe('1664');
  });

  it('takes the first brand as the brewery', () => {
    expect(brandToBrewery('BrewDog, BrewDog PLC')).toBe('BrewDog');
    expect(brandToBrewery(' , Fuller’s')).toBe('Fuller’s');
    expect(brandToBrewery('')).toBe('');
    expect(brandToBrewery(undefined)).toBe('');
  });
});

describe('reading ABV and style', () => {
  it('reads ABV from the nutrition table, then the name', () => {
    expect(offAbv({ nutriments: { alcohol_100g: 4.3 } })).toBe(4.3);
    expect(offAbv({ nutriments: { alcohol: '5,2' } })).toBe(5.2);
    expect(offAbv({ nutriments: { alcohol_100g: 4.25 } })).toBe(4.3);
    expect(offAbv({ product_name: 'Jaipur 5.9%' })).toBe(5.9);
    expect(offAbv({ quantity: '330 ml, 4,5 %' })).toBe(4.5);
    expect(offAbv({ product_name: 'Neck Oil' })).toBeNull();
  });

  it('ignores numbers that can’t be a beer’s ABV', () => {
    expect(offAbv({ nutriments: { alcohol_100g: 40 }, product_name: 'Something 4.5%' })).toBe(4.5);
    expect(offAbv({ nutriments: { alcohol_100g: 'n/a' } })).toBeNull();
  });

  it.each([
    ['Jaipur IPA', 'IPA'],
    ['Lupuloid India Pale Ale', 'IPA'],
    ['Gamma Ray American Pale Ale', 'Pale Ale'],
    ['Hazy Jane New England IPA', 'Hazy IPA'],
    ['Elvis Juice Double IPA', 'Double IPA'],
    ['Neck Oil Session IPA', 'Session IPA'],
    ['Hop Fields Rye IPA', 'Rye IPA'],
    ['Red’s RyePA', 'Rye IPA'],
    ['Russian Imperial Stout', 'Imperial Stout'],
    ['Milk Stout Nitro', 'Milk Stout'],
    ['Pilsner Urquell', 'Pilsner'],
    ['Old Rosie Cider', 'Cider'],
    ['Westmalle Tripel', 'Tripel'],
    ['Erdinger Weissbier', 'Hefeweizen'],
    ['Hop Garden Blonde Ale', 'Blonde'],
    // the new styles, each before the broader one it would otherwise land in
    ['Mosaic Hazy DIPA', 'Hazy Double IPA'],
    ['Double Hazy IPA', 'Hazy Double IPA'],
    ['Imperial New England IPA', 'Hazy Double IPA'],
    ['Pliny the Younger Triple IPA', 'Triple IPA'],
    ['Wild Card Black IPA', 'Black IPA'],
    ['Cascadian Dark Ale', 'Black IPA'],
    ['Hop Back Red IPA', 'Red IPA'],
    ['Pacific Cold IPA', 'Cold IPA'],
    ['Proper Job English IPA', 'English IPA'],
    ['Wheat IPA', 'White IPA'],
    ['Houblon Belgian IPA', 'Belgian IPA'],
    ['Brut IPA', 'Brut IPA'],
    ['Mango Milkshake IPA', 'Milkshake IPA'],
    ['Passion Fruit Sour IPA', 'Sour IPA'],
    ['Faith Hazy Pale Ale', 'Hazy Pale Ale'],
    ['Hazy Pale Lager', 'Lager'],
    ['Session XPA', 'Extra Pale Ale'],
    ['De Koninck Belgian Pale Ale', 'Belgian Pale Ale'],
    ['Dry Hopped India Pale Lager', 'India Pale Lager'],
    ['Früh Kölsch', 'Kölsch'],
    ['Kellerbier', 'Kellerbier'],
    ['Vienna Lager', 'Vienna Lager'],
    ['Oktoberfest Festbier', 'Festbier'],
    ['Oktoberfest Märzen', 'Märzen'],
    ['Munich Dunkel', 'Dunkel'],
    ['Köstritzer Schwarzbier', 'Schwarzbier'],
    ['Salvator Doppelbock', 'Doppelbock'],
    ['Aventinus Weizen-Doppelbock', 'Weizenbock'],
    ['Franziskaner Weissbier Dunkel', 'Dunkelweizen'],
    ['Espresso Stout', 'Coffee Stout'],
    ['Barrel-Aged Imperial Stout', 'Barrel-Aged Stout'],
    ['Imperial Pastry Stout', 'Pastry Stout'],
    ['Baltic Porter', 'Baltic Porter'],
    ['Oude Kriek', 'Fruit Lambic'],
    ['Rodenbach Flanders Red Ale', 'Flanders Red'],
    ['Liefmans Oud Bruin', 'Oud Bruin'],
    ['Raspberry Fruited Sour', 'Fruited Sour'],
    ['Bière de Garde', 'Bière de Garde'],
    ['Scottish Export', 'Scottish Ale'],
    ['Strawberry & Lime Fruit Cider', 'Fruit Cider'],
    // the styles added after that
    ['Young’s Double Chocolate Stout', 'Chocolate Stout'],
    ['Choc Stout', 'Chocolate Stout'],
    ['Vanilla Stout', 'Flavoured Stout'],
    ['Peanut Butter Stout', 'Flavoured Stout'],
    ['Golden Stout', 'White Stout'],
    ['Guinness Foreign Extra Stout', 'Foreign Extra Stout'],
    ['Murphy’s Irish Stout', 'Irish Stout'],
    ['Marston’s Oyster Stout', 'Oyster Stout'],
    ['Plum Porter', 'Flavoured Porter'],
    ['Imperial Porter', 'Imperial Porter'],
    ['Oat Cream IPA', 'Oat Cream IPA'],
    ['Oat IPA', 'Oat Cream IPA'],
    ['Mango Fruited IPA', 'Fruited IPA'],
    ['Passion Fruit IPA', 'Fruited IPA'],
    ['NZ IPA', 'New Zealand IPA'],
    ['Kernel Table Beer', 'Table Beer'],
    ['Bohemian Pils', 'Czech Pilsner'],
    ['Bitburger German Pils', 'German Pilsner'],
    ['Tipopils Italian Pilsner', 'Italian Pilsner'],
    ['Uerige Alt', 'Altbier'],
    ['Amber Lager', 'Vienna Lager'],
    ['Mango Smoothie Sour', 'Smoothie Sour'],
    ['Belgian Strong Golden Ale', 'Belgian Golden Strong'],
    ['Belgian Strong Dark Ale', 'Belgian Dark Strong'],
    ['Früli Belgian Fruit Beer', 'Belgian Fruit Beer'],
    ['Winter Ale', 'Winter Warmer'],
    ['Organic Honey Dew', 'Honey Beer'],
    ['Leffe Blonde', null], // a name that only says “blonde” leaves it to the categories
    ['Old Peculier', null],
    ['Sourdough', null], // “sour” only as a whole word
  ])('%s → %s', (name, style) => {
    expect(guessStyle(name)).toBe(style);
  });

  it('falls back to the categories', () => {
    expect(guessStyle('Old Peculier', undefined, 'old ales | british beers')).toBe('Old Ale');
  });

  it('reads “blond beers” as Blonde, unless the categories say lager or abbey', () => {
    expect(guessStyle('Saltaire Blonde', undefined, 'blond beers')).toBe('Blonde');
    expect(guessStyle('Leffe Blonde', undefined, 'belgian beers | abbey beers | blond beers')).toBe('Belgian Blonde');
    expect(guessStyle('Kronenbourg 1664', undefined, 'lagers | blond beers')).toBe('Lager');
  });

  it('only guesses styles the app offers', () => {
    for (const style of GUESSABLE_STYLES) expect(ALL_STYLES).toContain(style);
  });

  it('reads each style’s own name as that style, so no broader rule comes first', () => {
    // “Blonde” on its own is left to the categories (see above)
    for (const style of GUESSABLE_STYLES.filter((s) => s !== 'Blonde')) expect(guessStyle(style)).toBe(style);
  });
});

describe('telling beer from everything else', () => {
  it('knows beer, cider and their kinds', () => {
    expect(isDrink({ categories_tags: BEER_TAGS })).toBe(true);
    expect(isDrink({ categories_tags: ['en:ciders'] })).toBe(true);
    expect(isDrink({ categories_tags: ['en:india-pale-ales'] })).toBe(true);
    expect(isDrink({ categories_tags: ['en:alcoholic-beverages'] })).toBe(true);
  });

  it('turns away wine, spirits and food', () => {
    expect(isDrink({ categories_tags: ['en:alcoholic-beverages', 'en:wines', 'en:red-wines'] })).toBe(false);
    expect(isDrink({ categories_tags: ['en:alcoholic-beverages', 'en:gins'] })).toBe(false);
    expect(isDrink({ categories_tags: ['en:snacks', 'en:crisps'] })).toBe(false);
    expect(isDrink({})).toBe(false);
  });
});

describe('products as beers', () => {
  const neckOil: OffProduct = {
    code: '5060358320044',
    product_name: 'Neck Oil Session IPA 4 x 330ml',
    brands: 'Beavertown',
    categories_tags: [...BEER_TAGS, 'en:session-ipas'],
    countries_tags: ['en:united-kingdom'],
    nutriments: { alcohol_100g: 4.3 },
  };

  it('works out name, brewery, style and ABV', () => {
    expect(offToBeer(neckOil)).toEqual({
      name: 'Neck Oil Session IPA',
      brewery: 'Beavertown',
      style: 'Session IPA',
      abv: 4.3,
      code: '5060358320044',
      uk: true,
    });
  });

  it('needs a name, and a brand unless told otherwise', () => {
    expect(offToBeer({ brands: 'Beavertown' })).toBeNull();
    expect(offToBeer({ product_name: 'Neck Oil' })).toBeNull();
    expect(offToBeer({ product_name: 'Neck Oil' }, false)).toMatchObject({ name: 'Neck Oil', brewery: '' });
  });

  it('keeps one of each beer, the fullest, UK ones first', () => {
    const beers = toBeers([
      { product_name: 'Birra Moretti', brands: 'Birra Moretti' },
      { product_name: 'Neck Oil 440ml can', brands: 'Beavertown', nutriments: { alcohol_100g: 4.3 } },
      { product_name: 'Neck Oil', brands: 'Beavertown Brewery', countries_tags: ['en:united-kingdom'], code: '123' },
      { product_name: '', brands: 'Nobody' },
    ]);
    expect(beers.map((b) => `${b.brewery}: ${b.name}`)).toEqual(['Beavertown Brewery: Neck Oil', 'Birra Moretti: Birra Moretti']);
    // the UK record wins, and borrows the ABV the other one had; "123" isn't a barcode
    expect(beers[0]).toMatchObject({ brewery: 'Beavertown Brewery', abv: 4.3, uk: true, code: null });
  });
});

describe('barcodes', () => {
  it('checks the check digit', () => {
    expect(validBarcode('5012345678900')).toBe(true);
    expect(validBarcode('5012345678901')).toBe(false);
    expect(validBarcode('96385074')).toBe(true); // EAN-8
    expect(validBarcode('036000291452')).toBe(true); // UPC-A
    expect(validBarcode('12345')).toBe(false);
    expect(validBarcode('50123456789OO')).toBe(false);
  });

  it('expands UPC-E to the UPC-A that databases list', () => {
    expect(expandUpcE('01234565')).toBe('012345000065');
    expect(expandUpcE('04252614')).toBe('042100005264');
    expect(validBarcode(expandUpcE('04252614'))).toBe(true);
    expect(expandUpcE('5012345678900')).toBe('5012345678900');
  });
});

describe('asking Open Food Facts', () => {
  function memoryStorage(): Storage {
    const m = new Map<string, string>();
    return {
      get length() {
        return m.size;
      },
      clear: () => m.clear(),
      getItem: (k: string) => m.get(k) ?? null,
      key: (i: number) => [...m.keys()][i] ?? null,
      removeItem: (k: string) => void m.delete(k),
      setItem: (k: string, v: string) => void m.set(k, String(v)),
    };
  }

  type Reply = Response | Error;
  function stubFetch(reply: (url: URL) => Reply) {
    const calls: URL[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const u = new URL(url);
      calls.push(u);
      const r = reply(u);
      if (r instanceof Error) throw r;
      return r;
    });
    return calls;
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  const products: OffProduct[] = [
    { product_name: 'Jaipur IPA 500ml', brands: 'Thornbridge', categories_tags: BEER_TAGS, nutriments: { alcohol_100g: 5.9 } },
    { product_name: 'Jaipur Chardonnay', brands: 'Somebody', categories_tags: ['en:alcoholic-beverages', 'en:wines'] },
  ];

  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('searches alcoholic drinks only, and keeps the beers', async () => {
    const calls = stubFetch(() => json({ products }));
    const beers = await searchOff('jaipur');
    expect(beers.map((b) => b.name)).toEqual(['Jaipur IPA']);
    const q = calls[0].searchParams;
    expect(calls[0].pathname).toBe('/cgi/search.pl');
    expect([q.get('search_terms'), q.get('json'), q.get('tag_0'), q.get('tagtype_0')]).toEqual([
      'jaipur',
      '1',
      'alcoholic-beverages',
      'categories',
    ]);
  });

  it('answers a repeat search from memory', async () => {
    const calls = stubFetch(() => json({ products }));
    await searchOff('jaipur ipa');
    await searchOff('  Jaipur IPA ');
    expect(calls).toHaveLength(1);
  });

  it('stays under ten searches a minute', async () => {
    stubFetch(() => json({ products: [] }));
    const t0 = Date.parse('2027-01-08T21:00:00Z');
    for (let i = 0; i < 9; i++) await searchOff(`beer ${i}`, undefined, t0 + i * 1000);
    expect(searchWait(t0 + 10_000)).toBe(50);
    await expect(searchOff('beer 9', undefined, t0 + 10_000)).rejects.toThrow('Try again in 50 s');
    await expect(searchOff('beer 9', undefined, t0 + 60_001)).resolves.toEqual([]);
  });

  it.each<[string, () => Reply, string]>([
    ['busy', () => json({}, 429), 'Open Food Facts is busy. Try again in a minute.'],
    ['down', () => json({}, 503), 'Open Food Facts is busy. Try again in a minute.'],
    ['broken', () => json({}, 500), 'Open Food Facts answered with error 500.'],
    ['unreachable', () => new TypeError('fetch failed'), 'Couldn’t reach Open Food Facts (no signal?).'],
    ['a web page', () => new Response('<html>', { status: 200 }), 'Open Food Facts sent something unreadable.'],
    ['no products', () => json({ count: 0 }), 'Open Food Facts sent something unreadable.'],
  ])('says so when it is %s', async (what, reply, message) => {
    stubFetch(reply);
    const err = await searchOff(`search when ${what}`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OffError);
    expect((err as Error).message).toBe(message);
  });

  it('passes on a cancelled request as it is', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    vi.stubGlobal('fetch', async () => {
      throw new DOMException('Aborted', 'AbortError');
    });
    const err = await searchOff('cancelled', ctrl.signal).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(OffError);
  });

  const jaipurProduct = { product: products[0], status: 1 };

  it('looks up a barcode', async () => {
    const calls = stubFetch(() => json(jaipurProduct));
    await expect(lookupBarcode('5012345678900')).resolves.toMatchObject({ name: 'Jaipur IPA', brewery: 'Thornbridge', abv: 5.9, code: '5012345678900' });
    expect(calls[0].pathname).toBe('/api/v2/product/5012345678900.json');
  });

  it('says a barcode isn’t known, however Open Food Facts puts it', async () => {
    stubFetch(() => json({ status: 0, status_verbose: 'product not found' }, 404));
    await expect(lookupBarcode('5012345678900')).resolves.toBeNull();
    stubFetch(() => json({ status: 0, status_verbose: 'product not found' }));
    await expect(lookupBarcode('5012345678900')).resolves.toBeNull();
  });

  it('tries a 12-digit UPC as a 13-digit EAN too', async () => {
    const calls = stubFetch((u) => (u.pathname.includes('/0036000291452') ? json(jaipurProduct) : json({ status: 0 }, 404)));
    await expect(lookupBarcode('036000291452')).resolves.toMatchObject({ name: 'Jaipur IPA', code: '036000291452' });
    expect(calls).toHaveLength(2);
  });

  it('flags a barcode that isn’t a drink', async () => {
    stubFetch(() => json({ status: 1, product: { product_name: 'Ready Salted', brands: 'Walkers', categories_tags: ['en:snacks'] } }));
    await expect(lookupBarcode('5012345678900')).resolves.toMatchObject({ name: 'Ready Salted', notDrink: true });
  });

  it('fills in what it can when the product has no brand', async () => {
    stubFetch(() => json({ status: 1, product: { product_name: 'Neck Oil', categories_tags: BEER_TAGS } }));
    await expect(lookupBarcode('5012345678900')).resolves.toMatchObject({ name: 'Neck Oil', brewery: '' });
  });

  it('remembers barcodes on the phone, without asking again', async () => {
    const calls = stubFetch(() => new TypeError('fetch failed'));
    rememberBarcode('5012345678900', { name: 'Jaipur IPA', brewery: 'Thornbridge', style: 'IPA', abv: 5.9 });
    await expect(lookupBarcode('5012345678900')).resolves.toMatchObject({ name: 'Jaipur IPA', code: '5012345678900' });
    expect(calls).toHaveLength(0);
    await expect(lookupBarcode('96385074')).rejects.toThrow('Couldn’t reach Open Food Facts');
  });

  it('keeps the 500 most recent barcodes', () => {
    for (let i = 0; i < 505; i++) rememberBarcode(String(10_000_000 + i), { name: `Beer ${i}`, brewery: 'B', style: null, abv: null });
    const kept = Object.keys(JSON.parse(localStorage.getItem('beer1000-barcodes')!) as object);
    expect(kept).toHaveLength(500);
    expect(kept).not.toContain('10000000');
    expect(kept).toContain('10000504');
  });
});
