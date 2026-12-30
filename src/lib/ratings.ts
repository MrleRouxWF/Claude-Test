// The group's rating scale (agreed in December 2026), so that a 7 means the
// same to everyone. The log form shows the words for the number picked, and
// all ten under “How we rate”. Ratings are whole numbers from 1 to 10.
export const RATINGS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const WORDS: Record<number, string> = {
  1: 'may as well drink bleach',
  2: 'barely registers as beer',
  3: 'just about keep it down',
  4: 'okay, probably',
  5: 'average',
  6: 'would have again',
  7: 'would seek out at home',
  8: 'would buy keg',
  9: 'it’s the best in the world',
  10: 'have died and gone to heaven',
};

/** What a rating means on the group's scale (“would have again”), or '' for anything else. */
export function ratingWords(n: number | null | undefined): string {
  return n == null ? '' : (WORDS[n] ?? '');
}
