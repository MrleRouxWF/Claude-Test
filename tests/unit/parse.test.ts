import { describe, expect, it } from 'vitest';
import { csvCell } from '../../src/lib/csv';
import { parseAbv, parsePrice } from '../../src/lib/parse';
import { units } from '../../src/lib/styles';

describe('prices', () => {
  it('reads pounds and pence however they are typed', () => {
    expect(parsePrice('£5.40')).toBe(540);
    expect(parsePrice('5.40')).toBe(540);
    expect(parsePrice('5,40')).toBe(540);
    expect(parsePrice('540')).toBe(540);
    expect(parsePrice('5')).toBe(500);
    expect(parsePrice('£ 6')).toBe(600);
    expect(parsePrice('80p')).toBe(80);
  });
  it('treats whole numbers under 50 as pounds and the rest as pence', () => {
    expect(parsePrice('49')).toBe(4900);
    expect(parsePrice('65')).toBe(65);
  });
  it('is blank when blank and NaN when nonsense', () => {
    expect(parsePrice('')).toBeNull();
    expect(parsePrice('  ')).toBeNull();
    expect(parsePrice('abc')).toBeNaN();
    expect(parsePrice('p')).toBeNaN();
    expect(parsePrice('-2')).toBeNaN();
    expect(parsePrice('2000.00')).toBeNaN();
  });
});

describe('ABV', () => {
  it('reads a percentage to one decimal place', () => {
    expect(parseAbv('5.4')).toBe(5.4);
    expect(parseAbv('5,4%')).toBe(5.4);
    expect(parseAbv('4.56')).toBe(4.6);
    expect(parseAbv('0')).toBe(0);
  });
  it('rejects the impossible', () => {
    expect(parseAbv('')).toBeNull();
    expect(parseAbv('71')).toBeNaN();
    expect(parseAbv('strong')).toBeNaN();
  });
});

describe('UK units', () => {
  it('are ml × ABV ÷ 1000', () => {
    expect(units(568, 5)).toBeCloseTo(2.84, 5);
    expect(units(568, null)).toBe(0);
  });
});

describe('spreadsheet export', () => {
  it('quotes commas and quotes', () => {
    expect(csvCell('Pale, hazy')).toBe('"Pale, hazy"');
    expect(csvCell('the "good" one')).toBe('"the ""good"" one"');
    expect(csvCell(null)).toBe('');
  });
  it('defuses text that a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+44 113')).toBe("'+44 113");
  });
  it('leaves negative numbers alone', () => {
    expect(csvCell(-1.5492)).toBe('-1.5492');
  });
});
