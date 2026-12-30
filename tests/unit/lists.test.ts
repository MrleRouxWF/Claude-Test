import { describe, expect, it } from 'vitest';
import { csvRow, listToText, looseBreweryKey, matchItems, MAX_ITEMS, MAX_TEXT, parseList, STYLE_WORDS, styleFromName, styleWords, tidyCase } from '../../src/lib/lists';
import { ALL_STYLES, STYLE_AKA, styleLabel } from '../../src/lib/styles';
import { beerKey } from '../../src/lib/normalize';
import type { Beer, ListItem } from '../../src/lib/types';

const brief = (text: string, opts = {}) =>
  parseList(text, opts).beers.map((b) => [b.brewery, b.name, b.style, b.abv].filter((x) => x != null).join(' / '));

describe('reading pasted lists', () => {
  it('reads a festival programme: brewery, beer, ABV, style, with headings', () => {
    const text = `CASK BAR
Abbeydale | Moonshine | 4.3% | Pale
Thornbridge | Jaipur | 5.9% | IPA
Timothy Taylor | Landlord | 4.3% | Best Bitter

KEG BAR
Northern Monk | Faith | 5.4% | Hazy Pale
Kirkstall | Dissolution Extra IPA | 6.0% | IPA`;
    const r = parseList(text);
    expect(brief(text)).toEqual([
      'Abbeydale / Moonshine / Pale Ale / 4.3',
      'Thornbridge / Jaipur / IPA / 5.9',
      'Timothy Taylor / Landlord / Best Bitter / 4.3',
      'Northern Monk / Faith / Hazy Pale Ale / 5.4',
      'Kirkstall / Dissolution Extra IPA / IPA / 6',
    ]);
    expect(r.headings).toEqual(['CASK BAR', 'KEG BAR']);
    expect(r.noBrewery).toEqual([]);
    expect(r.beers[1].line).toBe(3);
  });

  it('reads a tap list with dashes, prices, sizes and bullet points', () => {
    expect(
      brief(`• Thornbridge – Jaipur – 5.9% – £5.20 a pint
• Black Sheep - Riggwelter - 5.7% (cask)
1. Vocation — Heart & Soul — 4.4% — 330ml can`),
    ).toEqual(['Thornbridge / Jaipur / 5.9', 'Black Sheep / Riggwelter / 5.7', 'Vocation / Heart & Soul / 4.4']);
  });

  it('takes a brewery in brackets at the end, but not a town', () => {
    expect(brief('Jaipur IPA (Thornbridge) 5.9%\nAbbeydale (Sheffield) - Moonshine - 4.3%')).toEqual([
      'Thornbridge / Jaipur IPA / IPA / 5.9',
      'Abbeydale / Moonshine / 4.3',
    ]);
  });

  it('works out when the beer comes first, and can be told', () => {
    const text = 'Jaipur - Thornbridge Brewery - 5.9%\nFaith - Northern Monk Brew Co - 5.4%\nLandlord - Timothy Taylor - 4.3%';
    const r = parseList(text);
    expect(r.order).toBe('beer-first');
    expect(brief(text)).toEqual(['Thornbridge Brewery / Jaipur / 5.9', 'Northern Monk Brew Co / Faith / 5.4', 'Timothy Taylor / Landlord / 4.3']);
    expect(brief('Jaipur - Thornbridge\nFaith - Northern Monk', { order: 'beer-first' })).toEqual(['Thornbridge / Jaipur', 'Northern Monk / Faith']);
    expect(brief('Jaipur - Thornbridge', { order: 'brewery-first' })).toEqual(['Jaipur / Thornbridge']);
  });

  it('splits "Kirkstall Three Swords" when the brewery is known', () => {
    const r = parseList('Kirkstall Three Swords 4.5%\nNorthern Monk Faith 5.4%\nMystery Beer 4.0%', { knownBreweries: ['Kirkstall', 'Northern Monk Brew Co'] });
    expect(r.beers.map((b) => `${b.brewery} / ${b.name}`)).toEqual(['Kirkstall / Three Swords', 'Northern Monk Brew Co / Faith']);
    expect(r.noBrewery.map((b) => b.name)).toEqual(['Mystery Beer']);
  });

  it('spots a brewery written shorter, without mixing up different ones', () => {
    expect(looseBreweryKey('Northern Monk Brew Co')).toBe(looseBreweryKey('Northern Monk'));
    expect(looseBreweryKey('Saltaire Brewery')).toBe(looseBreweryKey('Saltaire'));
    expect(looseBreweryKey('Brew York')).not.toBe(looseBreweryKey('York Brewery'));
    expect(brief('York Guzzler 3.6%', { knownBreweries: ['Brew York'] })).toEqual([]);
  });

  it('learns breweries from the clear lines of the same list', () => {
    expect(brief('Kirkstall - Three Swords - 4.5%\nKirkstall Virtue 3.8%')).toEqual(['Kirkstall / Three Swords / 4.5', 'Kirkstall / Virtue / 3.8']);
  });

  it('puts every beer under one brewery when told (a taproom list)', () => {
    expect(brief('Jaipur 5.9%\nWild Swan - Pale - 3.5%\nThornbridge - Lord Marples - 4%', { brewery: 'Thornbridge' })).toEqual([
      'Thornbridge / Jaipur / 5.9',
      'Thornbridge / Wild Swan / Pale Ale / 3.5',
      'Thornbridge / Lord Marples / 4',
    ]);
  });

  it('reads a spreadsheet pasted in, columns in any order', () => {
    const tsv = 'Beer\tBrewery\tABV\tStyle\nJaipur\tThornbridge\t5.9\tIPA\nLandlord\tTimothy Taylor\t4.3%\tBitter\nNo brewery here\t\t4\t';
    const r = parseList(tsv);
    expect(brief(tsv)).toEqual(['Thornbridge / Jaipur / IPA / 5.9', 'Timothy Taylor / Landlord / Bitter / 4.3']);
    expect(r.noBrewery.map((b) => b.name)).toEqual(['No brewery here']);
  });

  it('reads CSV with quotes and a header row', () => {
    expect(csvRow('"Fuller, Smith & Turner","London Pride","4.1",""')).toEqual(['Fuller, Smith & Turner', 'London Pride', '4.1', '']);
    expect(csvRow('a,"say ""hi""",c')).toEqual(['a', 'say "hi"', 'c']);
    expect(brief('Brewery,Beer,ABV\n"Fuller, Smith & Turner",London Pride,4.1\nKernel,Table Beer,3.1')).toEqual([
      'Fuller, Smith & Turner / London Pride / 4.1',
      'Kernel / Table Beer / Table Beer / 3.1', // the name gives the style away
    ]);
  });

  it('keeps a beer once, however it is typed, and counts the repeats', () => {
    const r = parseList('Thornbridge - Jaipur - 5.9%\nTHORNBRIDGE BREWERY - JAIPUR - 5.9%\nThornbridge - Jaipur (cask) - 5.9%');
    expect(r.beers).toHaveLength(1);
    expect(r.repeats).toBe(2);
  });

  it('copes with a beer named after its style', () => {
    expect(brief('Black Sheep - Bitter - 3.8%\nBlack Sheep - Best Bitter - Bitter - 4.1%')).toEqual([
      'Black Sheep / Bitter / Bitter / 3.8',
      'Black Sheep / Best Bitter / Bitter / 4.1',
    ]);
  });

  it('turns shouting into normal case', () => {
    expect(brief('THORNBRIDGE - JAIPUR IPA - 5.9%')).toEqual(['Thornbridge / Jaipur IPA / IPA / 5.9']);
    expect(tidyCase('DDH PALE')).toBe('DDH Pale');
    expect(tidyCase('BrewDog')).toBe('BrewDog');
  });

  it('ignores blank lines, comments and lines with no words', () => {
    const r = parseList('\n# my list\n// notes\n---\n12345\nThornbridge - Jaipur - 5.9%\n\n');
    expect(r.beers.map((b) => b.name)).toEqual(['Jaipur']);
    expect(r.noBrewery).toEqual([]);
  });

  it('leaves out lines too long to be a beer, as the database would refuse them', () => {
    const blurb = `Thornbridge - ${'A lovely hazy pale with notes of mango, passion fruit and pine, brewed with Citra and Mosaic, '.repeat(2)}- 5.9%`;
    const r = parseList(`Thornbridge - Jaipur - 5.9%\n${blurb}`);
    expect(r.beers.map((b) => b.name)).toEqual(['Jaipur']);
    expect(r.tooLong.map((b) => b.line)).toEqual([2]);
    expect(parseList(`Thornbridge - ${'x'.repeat(MAX_TEXT)}`).tooLong).toHaveLength(0);
  });

  it('stops at the 1,000 beers a list can hold', () => {
    const text = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => `Brewery ${i} - Beer ${i}`).join('\n');
    const r = parseList(text);
    expect(r.beers).toHaveLength(MAX_ITEMS);
    expect(r.overLimit).toBe(5);
  });

  it('reads back a saved list exactly', () => {
    const items = [
      { name: 'Jaipur', brewery: 'Thornbridge', style: 'IPA', abv: 5.9 },
      { name: 'Bitter', brewery: 'Black Sheep', style: null, abv: 3.8 },
      { name: 'Best Bitter', brewery: 'Black Sheep', style: 'Bitter', abv: 4.1 },
      { name: 'Faith', brewery: 'Northern Monk', style: 'Hazy IPA', abv: null },
      { name: 'Table Beer', brewery: 'The Kernel', style: 'Pale Ale', abv: 3 },
    ];
    const back = parseList(listToText(items)).beers.map(({ name, brewery, style, abv }) => ({ name, brewery, style, abv }));
    // a style the name gives away is filled in ("Bitter" by Black Sheep is a bitter)
    expect(back).toEqual(items.map((i) => (i.name === 'Bitter' ? { ...i, style: 'Bitter' } : i)));
  });
});

describe('styles in lists', () => {
  it('reads a style column, in festival shorthand too', () => {
    expect(styleWords('Pale')).toBe('Pale Ale');
    expect(styleWords('NEIPA')).toBe('Hazy IPA');
    expect(styleWords('Imperial Stout')).toBe('Imperial Stout');
    expect(styleWords('Märzen')).toBe('Märzen');
    expect(styleWords('Blonde')).toBe('Blonde');
    expect(styleWords('Blond ale')).toBe('Blonde');
    expect(styleWords('Golden')).toBe('Golden Ale');
    expect(styleWords('Belgian Blond')).toBe('Belgian Blonde');
    expect(styleWords('Rye IPA')).toBe('Rye IPA');
    expect(styleWords('Rye India Pale Ale')).toBe('Rye IPA');
    expect(styleWords('Rye')).toBeNull();
    expect(styleWords('Moonshine')).toBeNull();
  });

  it('knows the IPA family’s shorthand', () => {
    expect(styleWords('Hazy Pale')).toBe('Hazy Pale Ale');
    expect(styleWords('XPA')).toBe('Extra Pale Ale');
    expect(styleWords('DIPA')).toBe('Double IPA');
    expect(styleWords('Hazy DIPA')).toBe('Hazy Double IPA');
    expect(styleWords('TIPA')).toBe('Triple IPA');
    expect(styleWords('Triple IPA')).toBe('Triple IPA');
    expect(styleWords('Black IPA')).toBe('Black IPA');
    expect(styleWords('Cascadian Dark Ale')).toBe('Black IPA');
    expect(styleWords('CDA')).toBe('Black IPA');
    expect(styleWords('Red IPA')).toBe('Red IPA');
    expect(styleWords('English IPA')).toBe('English IPA');
    expect(styleWords('Wheat IPA')).toBe('White IPA');
    expect(styleWords('Lactose IPA')).toBe('Milkshake IPA');
    expect(styleWords('IPL')).toBe('India Pale Lager');
  });

  it('knows the new lagers, stouts, sours and ciders', () => {
    expect(styleWords('Kolsch')).toBe('Kölsch');
    expect(styleWords('Koelsch')).toBe('Kölsch');
    expect(styleWords('Kellerbier')).toBe('Kellerbier');
    expect(styleWords('Festbier')).toBe('Festbier');
    expect(styleWords('Dunkel')).toBe('Dunkel');
    expect(styleWords('Black Lager')).toBe('Schwarzbier');
    expect(styleWords('Doppelbock')).toBe('Doppelbock');
    expect(styleWords('Dunkelweizen')).toBe('Dunkelweizen');
    expect(styleWords('Baltic Porter')).toBe('Baltic Porter');
    expect(styleWords('BA Imperial Stout')).toBe('Barrel-Aged Stout');
    expect(styleWords('Barrel Aged Stout')).toBe('Barrel-Aged Stout');
    expect(styleWords('Kriek')).toBe('Fruit Lambic');
    expect(styleWords('Fruit Sour')).toBe('Fruited Sour');
    expect(styleWords('Flanders Red Ale')).toBe('Flanders Red');
    expect(styleWords('Biere de Garde')).toBe('Bière de Garde');
    expect(styleWords('Flavoured Cider')).toBe('Fruit Cider');
  });

  it('knows the other names stouts, IPAs, pilsners and Belgian beers go by', () => {
    expect(styleWords('NEIPA')).toBe('Hazy IPA');
    expect(styleWords('Oat IPA')).toBe('Oat Cream IPA');
    expect(styleWords('Fruit IPA')).toBe('Fruited IPA');
    expect(styleWords('NZ IPA')).toBe('New Zealand IPA');
    expect(styleWords('Choc Stout')).toBe('Chocolate Stout');
    expect(styleWords('Golden Stout')).toBe('White Stout');
    expect(styleWords('Vanilla Stout')).toBe('Flavoured Stout');
    expect(styleWords('Dry Stout')).toBe('Irish Stout');
    expect(styleWords('Export Stout')).toBe('Foreign Extra Stout');
    expect(styleWords('Plum Porter')).toBe('Flavoured Porter');
    expect(styleWords('Double Porter')).toBe('Imperial Porter');
    expect(styleWords('Czech Pils')).toBe('Czech Pilsner');
    expect(styleWords('German Pils')).toBe('German Pilsner');
    expect(styleWords('Italian Pils')).toBe('Italian Pilsner');
    expect(styleWords('Alt')).toBe('Altbier');
    expect(styleWords('Amber Lager')).toBe('Vienna Lager');
    expect(styleWords('Pastry Sour')).toBe('Smoothie Sour');
    expect(styleWords('Brett')).toBe('Wild Ale');
    expect(styleWords('Belgian Strong Dark Ale')).toBe('Belgian Dark Strong');
    expect(styleWords('Golden Strong Ale')).toBe('Belgian Golden Strong');
    expect(styleWords('Belgian Fruit')).toBe('Belgian Fruit Beer');
    expect(styleWords('Winter Ale')).toBe('Winter Warmer');
    expect(styleWords('Honey Ale')).toBe('Honey Beer');
  });

  it('reads every other name the style list shows as its style', () => {
    for (const [style, aka] of Object.entries(STYLE_AKA)) {
      expect(ALL_STYLES).toContain(style);
      for (const name of aka.split(', ')) expect(styleWords(name)).toBe(style);
    }
    expect(styleLabel('Hazy IPA')).toBe('Hazy IPA (NEIPA)');
    expect(styleLabel('IPA')).toBe('IPA');
  });

  it('reads every style’s own name as that style, and only gives styles the app offers', () => {
    for (const style of ALL_STYLES) expect(styleWords(style)).toBe(style);
    for (const style of Object.values(STYLE_WORDS)) expect(ALL_STYLES).toContain(style);
  });

  it('guesses from the name only when it’s clear', () => {
    expect(styleFromName('Jaipur IPA')).toBe('IPA');
    expect(styleFromName('Espresso Stout')).toBe('Coffee Stout');
    expect(styleFromName('Session IPA')).toBe('Session IPA');
    expect(styleFromName('Red Kite Rye IPA')).toBe('Rye IPA');
    expect(styleFromName('Wild Card Black IPA')).toBe('Black IPA');
    expect(styleFromName('Mosaic Hazy Double IPA')).toBe('Hazy Double IPA'); // the longest ending wins
    expect(styleFromName('Pacific Cold IPA')).toBe('Cold IPA');
    expect(styleFromName('Oktoberfest Festbier')).toBe('Festbier');
    expect(styleFromName('Double Chocolate Stout')).toBe('Chocolate Stout');
    expect(styleFromName('Plum Porter')).toBe('Flavoured Porter');
    expect(styleFromName('Uerige Alt')).toBe('Altbier');
    expect(styleFromName('Table Beer')).toBe('Table Beer');
    expect(styleFromName('Moo Brew Oat Cream IPA')).toBe('Oat Cream IPA');
    expect(styleFromName('Pale Rider')).toBeNull();
    expect(styleFromName('Ruby Red')).toBeNull();
  });
});

describe('matching list beers to the group’s', () => {
  const beer = (name: string, brewery: string, extra: Partial<Beer> = {}): Beer => ({
    id: `b-${name}`,
    name,
    brewery,
    style: null,
    abv: null,
    beer_key: beerKey(brewery, name),
    merged_into: null,
    merged_by: null,
    merged_at: null,
    created_by: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...extra,
  });
  const item = (name: string, brewery: string, pos = 0): ListItem => ({ pos, name, brewery, style: null, abv: null, beer_key: beerKey(brewery, name) });
  const group = [beer('Jaipur IPA', 'Thornbridge'), beer('Landlord', 'Timothy Taylor'), beer('Pale Ale', 'The Kernel'), beer('Old', 'Gone', { merged_into: 'x' })];

  it('finds the same beer typed differently, and likely ones', () => {
    const m = matchItems(
      [item('JAIPUR IPA', 'Thornbridge Brewery'), item('Jaipur', 'Thornbridge'), item('Landlord', 'Taylors'), item('Pale Ale', 'Marble'), item('Old', 'Gone')],
      group,
    );
    expect(m[0].beer?.name).toBe('Jaipur IPA');
    expect(m[1]).toMatchObject({ beer: null, maybe: { name: 'Jaipur IPA' } });
    expect(m[2].beer).toBeNull();
    // the same name from another brewery isn't the same beer
    expect(m[3]).toEqual({ beer: null, maybe: null });
    // merged-away beers don't count
    expect(m[4]).toEqual({ beer: null, maybe: null });
  });
});
