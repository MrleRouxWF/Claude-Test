import { describe, expect, it } from 'vitest';
import { breweryNames, checkDuplicates, searchBeers, similarity, typoDistance } from '../../src/lib/fuzzy';
import { beerKey, breweryKey, normText } from '../../src/lib/normalize';
import { beer } from './fixtures';

describe('normalising names', () => {
  it('ignores case, accents, apostrophes and punctuation', () => {
    expect(normText('  Éphémère  ')).toBe('ephemere');
    expect(normText('Fuller’s London Pride')).toBe('fullers london pride');
    expect(normText("Fuller's London-Pride!")).toBe('fullers london pride');
    expect(normText('Æcht Schlenkerla')).toBe('aecht schlenkerla');
    expect(normText('Rock & Roll')).toBe('rock and roll');
    expect(normText(null)).toBe('');
  });
  it('strips "the", "brewery", "co" and friends from brewery names', () => {
    expect(breweryKey('The Kernel Brewery')).toBe('kernel');
    expect(breweryKey('Kernel Brewing Co.')).toBe('kernel');
    expect(breweryKey('Brewery')).toBe('brewery'); // nothing left: keep it
  });
  it('builds one key per beer', () => {
    expect(beerKey('The Kernel', 'Table Beer')).toBe('kernel|table beer');
    expect(beerKey('Kernel Brewery', 'TABLE  beer')).toBe(beerKey('The Kernel', 'Table Beer'));
  });
});

describe('typo distance', () => {
  it('counts a swapped pair of letters as one edit', () => {
    expect(typoDistance('tabel', 'table')).toBe(1);
    expect(typoDistance('stout', 'stuot')).toBe(1);
    expect(typoDistance('porter', 'porter')).toBe(0);
    expect(typoDistance('lager', 'lagre')).toBe(1);
    expect(typoDistance('kernel', 'kernal')).toBe(1);
    expect(typoDistance('abc', 'xyzxyz', 2)).toBe(3); // gives up past the limit
  });
});

describe('searching for a beer at the bar', () => {
  const beers = [
    beer('1', 'Table Beer', 'The Kernel'),
    beer('2', 'Punk IPA', 'BrewDog'),
    beer('3', 'Pale Ale Citra', 'The Kernel'),
    beer('4', 'Elvis Juice', 'BrewDog'),
    beer('5', 'Old Punk', 'Someone', { merged_into: '2' }),
  ];
  const names = (q: string) => searchBeers(beers, q).map((h) => h.beer.name);

  it('finds by name, brewery or both', () => {
    expect(names('punk')[0]).toBe('Punk IPA');
    expect(names('kernel table')[0]).toBe('Table Beer');
    expect(names('brewdog elvis')[0]).toBe('Elvis Juice');
  });
  it('forgives typos', () => {
    expect(names('tabel')).toContain('Table Beer');
    expect(names('elvis juise')[0]).toBe('Elvis Juice');
  });
  it('hides beers that were merged away', () => {
    expect(names('old punk')).not.toContain('Old Punk');
  });
  it('finds nothing for an empty search', () => {
    expect(searchBeers(beers, '  ')).toEqual([]);
  });
});

describe('catching duplicates when adding a beer', () => {
  const beers = [beer('1', 'Table Beer', 'The Kernel'), beer('2', 'Punk IPA', 'BrewDog'), beer('3', 'Table Beer', 'Other Brewery')];

  it('spots the same beer spelt differently', () => {
    expect(checkDuplicates(beers, 'table beer', 'Kernel Brewery').exact?.id).toBe('1');
  });
  it('asks about near misses', () => {
    const r = checkDuplicates(beers, 'Tabel Beer', 'The Kernel');
    expect(r.exact).toBeNull();
    expect(r.similar.map((b) => b.id)).toContain('1');
  });
  it('leaves genuinely new beers alone', () => {
    const r = checkDuplicates(beers, 'Hazy Jane', 'BrewDog');
    expect(r.exact).toBeNull();
    expect(r.similar).toEqual([]);
  });
  it('scores trigram similarity from 0 to 1', () => {
    expect(similarity('table beer', 'table beer')).toBe(1);
    expect(similarity('', 'x')).toBe(0);
    expect(similarity('tabel beer', 'table beer')).toBeGreaterThan(0.5);
  });
});

describe('brewery autocomplete', () => {
  it('offers one spelling per brewery, most used first', () => {
    const beers = [
      beer('1', 'A', 'The Kernel'),
      beer('2', 'B', 'The Kernel'),
      beer('3', 'C', 'Kernel Brewery'),
      beer('4', 'D', 'BrewDog'),
    ];
    expect(breweryNames(beers)).toEqual(['The Kernel', 'BrewDog']);
  });
});
