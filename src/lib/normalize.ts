// Beer identity: "is this the same beer?" comes down to a normalised
// brewery + name key. This MUST match private.norm_text / brewery_key /
// beer_key in supabase/migrations/0001_init.sql — tests/db checks they agree.

const SPECIAL: ReadonlyArray<readonly [string, string]> = [
  ['ø', 'o'],
  ['æ', 'ae'],
  ['œ', 'oe'],
  ['ß', 'ss'],
  ['đ', 'd'],
  ['ł', 'l'],
  ['ı', 'i'],
  ['þ', 'th'],
  ['ð', 'd'],
];

/** Lower-case, strip accents and punctuation, "&" → "and", single spaces. */
export function normText(s: string | null | undefined): string {
  let v = (s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const [from, to] of SPECIAL) v = v.split(from).join(to);
  v = v.split('&').join(' and ');
  v = v.replace(/['’‘`´]/g, '');
  v = v.replace(/[^a-z0-9]+/g, ' ');
  return v.trim();
}

const BREWERY_NOISE = /\b(the|brewery|breweries|brewing|company|co|ltd|limited|plc)\b/g;

/** "The Kernel Brewery", "Kernel Brewing Co." and "kernel" all → "kernel". */
export function breweryKey(s: string | null | undefined): string {
  const v = normText(s);
  const stripped = v.replace(BREWERY_NOISE, ' ').replace(/\s+/g, ' ').trim();
  return stripped === '' ? v : stripped;
}

export function beerKey(brewery: string | null | undefined, name: string | null | undefined): string {
  return `${breweryKey(brewery)}|${normText(name)}`;
}
