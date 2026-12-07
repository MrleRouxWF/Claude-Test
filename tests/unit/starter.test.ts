import { describe, expect, it } from 'vitest';
import { STARTER_SOURCES } from '../../src/data/starterLists';
import { matchItems } from '../../src/lib/lists';
import { beerKey, breweryKey } from '../../src/lib/normalize';
import { isStarter, readStarter, starterList, starterLists } from '../../src/lib/starter';
import { isAlcoholFree, isCider } from '../../src/lib/styles';
import type { Beer } from '../../src/lib/types';

describe('the starter lists', () => {
  it('read without a single problem', () => {
    for (const source of STARTER_SOURCES) {
      const { items, problems } = readStarter(source.text);
      expect(problems, source.name).toEqual([]);
      expect(items.length, source.name).toBeGreaterThan(10);
    }
  });

  it('have stable, unique ids, and are known as starter lists', () => {
    const ids = starterLists().map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['starter-cask', 'starter-craft', 'starter-on-tap', 'starter-world', 'starter-alcohol-free', 'starter-cider']);
    expect(starterLists().every(isStarter)).toBe(true);
    expect(starterList('starter-cask')?.name).toBe('Cask classics');
    expect(starterList('starter-nope')).toBeUndefined();
  });

  it('list each beer once across all of them', () => {
    const seen = new Map<string, string>();
    for (const list of starterLists()) {
      for (const item of list.items) {
        expect(seen.get(item.beer_key), `${item.brewery} ${item.name} is in ${list.name} and ${seen.get(item.beer_key)}`).toBeUndefined();
        seen.set(item.beer_key, list.name);
      }
    }
    expect(seen.size).toBeGreaterThan(250);
  });

  it('spell each brewery one way, so its beers stay together', () => {
    const spellings = new Map<string, Set<string>>();
    for (const item of starterLists().flatMap((l) => l.items)) {
      const k = breweryKey(item.brewery);
      spellings.set(k, (spellings.get(k) ?? new Set()).add(item.brewery));
    }
    const mixed = [...spellings.values()].filter((s) => s.size > 1).map((s) => [...s]);
    expect(mixed).toEqual([]);
  });

  it('give every alcohol-free beer an ABV, so the rules can tell it is alcohol-free', () => {
    const af = starterList('starter-alcohol-free')!.items;
    expect(af.every((i) => i.abv != null && isAlcoholFree(i.abv))).toBe(true);
    // and nothing elsewhere is alcohol-free
    const others = starterLists().filter((l) => l.id !== 'starter-alcohol-free').flatMap((l) => l.items);
    expect(others.filter((i) => isAlcoholFree(i.abv)).map((i) => i.name)).toEqual([]);
  });

  it('keep cider on the cider list, and only there', () => {
    expect(starterList('starter-cider')!.items.every((i) => isCider(i.style))).toBe(true);
    const others = starterLists().filter((l) => l.id !== 'starter-cider').flatMap((l) => l.items);
    expect(others.filter((i) => isCider(i.style)).map((i) => i.name)).toEqual([]);
  });

  it('use the same beer keys as the app, so a logged beer ticks off', () => {
    const landlord = starterList('starter-cask')!.items.find((i) => i.name === 'Landlord')!;
    expect(landlord).toMatchObject({ brewery: 'Timothy Taylor', style: 'Pale Ale', abv: 4.3, beer_key: beerKey('Timothy Taylor', 'Landlord') });
    const logged: Beer = {
      id: 'b1',
      name: 'LANDLORD',
      brewery: 'Timothy Taylor’s Brewery',
      style: null,
      abv: null,
      beer_key: beerKey('Timothy Taylor’s Brewery', 'LANDLORD'),
      merged_into: null,
      merged_by: null,
      merged_at: null,
      created_by: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    };
    const [m] = matchItems([landlord], [logged]);
    // typed differently: an exact match if the keys agree, else at least a likely one
    expect(m.beer ?? m.maybe).toBe(logged);
    // phones type curly apostrophes, the lists have straight ones: the same beer either way
    const pride = starterList('starter-cask')!.items.find((i) => i.name === 'London Pride')!;
    expect(beerKey('Fuller’s', 'London Pride')).toBe(pride.beer_key);
  });
});

describe('reading a starter list', () => {
  it('reports lines that don’t fit instead of guessing', () => {
    const { items, problems } = readStarter(`
# a comment
Thornbridge | Jaipur | IPA | 5.9
Thornbridge | Jaipur | IPA | 5.9
Thornbridge | Wild Swan | Pale
Thornbridge |  | IPA | 5
Thornbridge | Halcyon | Imperial IPA | 7.4
Thornbridge | Lord Marples | Bitter | 4%
Thornbridge | Kipling | Pale Ale | 99
Thornbridge | AM:PM | |
`);
    expect(items.map((i) => [i.name, i.style, i.abv, i.pos])).toEqual([
      ['Jaipur', 'IPA', 5.9, 0],
      ['AM:PM', null, null, 1],
    ]);
    expect(problems.map((p) => [p.line, p.problem])).toEqual([
      // line 1 is the empty line after the opening backtick
      [4, 'listed twice'],
      [5, 'needs four parts: Brewery | Beer | Style | ABV'],
      [6, 'needs a brewery and a beer'],
      [7, '“Imperial IPA” isn’t one of the app’s styles'],
      [8, 'ABV must be a number like 4.5'],
      [9, 'ABV must be between 0 and 70'],
    ]);
  });
});
