import { describe, expect, it } from 'vitest';
import { RATINGS, ratingWords } from '../../src/lib/ratings';

describe('the rating scale', () => {
  it('has words for every rating the app takes, 1 to 10, and nothing else', () => {
    expect([...RATINGS]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (const n of RATINGS) expect(ratingWords(n)).not.toBe('');
    expect(ratingWords(0)).toBe('');
    expect(ratingWords(11)).toBe('');
    expect(ratingWords(null)).toBe('');
  });

  it('reads as the group wrote it: curly apostrophes, no full stops, short enough for one line', () => {
    expect(ratingWords(5)).toBe('average');
    expect(ratingWords(9)).toBe('it’s the best in the world');
    for (const n of RATINGS) {
      const w = ratingWords(n);
      expect(w).not.toMatch(/'/);
      expect(w).not.toMatch(/[.!]$/);
      expect(`${n} – ${w}`.length).toBeLessThanOrEqual(34);
    }
  });
});
