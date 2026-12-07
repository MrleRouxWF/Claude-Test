import { describe, expect, it } from 'vitest';
import { addDays, beerDayKey, calendarDayKey, dayOfWeek, daysBetween, weekStart } from '../../src/lib/time';

const LDN = 'Europe/London';
const day = (iso: string) => beerDayKey(new Date(iso), LDN);

describe('beer days run 04:00 to 04:00, London time', () => {
  it('in winter (GMT)', () => {
    expect(day('2027-01-08T00:30:00Z')).toBe('2027-01-07');
    expect(day('2027-01-08T03:59:00Z')).toBe('2027-01-07');
    expect(day('2027-01-08T04:00:00Z')).toBe('2027-01-08');
  });
  it('in summer (BST, an hour ahead of UTC)', () => {
    expect(day('2027-07-02T23:30:00Z')).toBe('2027-07-02'); // 00:30 BST on the 3rd
    expect(day('2027-07-03T02:59:00Z')).toBe('2027-07-02'); // 03:59 BST
    expect(day('2027-07-03T03:00:00Z')).toBe('2027-07-03'); // 04:00 BST
  });
  it('on the night the clocks go forward (28 March 2027)', () => {
    expect(day('2027-03-28T02:30:00Z')).toBe('2027-03-27'); // 03:30 BST
    expect(day('2027-03-28T03:30:00Z')).toBe('2027-03-28'); // 04:30 BST
  });
  it('on the night the clocks go back (31 October 2027)', () => {
    expect(day('2027-10-31T03:30:00Z')).toBe('2027-10-30'); // 03:30 GMT
    expect(day('2027-10-31T04:00:00Z')).toBe('2027-10-31'); // 04:00 GMT
  });
  it('uses the challenge’s zone, not the phone’s', () => {
    expect(calendarDayKey(new Date('2027-07-02T23:30:00Z'), LDN)).toBe('2027-07-03');
    expect(calendarDayKey(new Date('2027-07-02T23:30:00Z'), 'UTC')).toBe('2027-07-02');
  });
});

describe('day arithmetic', () => {
  it('counts days and weeks', () => {
    expect(daysBetween('2027-01-01', '2028-01-01')).toBe(365);
    expect(daysBetween('2028-01-01', '2029-01-01')).toBe(366);
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(dayOfWeek('2027-01-04')).toBe(0); // Monday
    expect(dayOfWeek('2027-01-10')).toBe(6); // Sunday
    expect(weekStart('2027-01-10')).toBe('2027-01-04');
  });
});
