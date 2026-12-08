// Finding beers by what someone half-remembers at the bar, and catching
// near-duplicates before they inflate the unique count.
import { beerKey, breweryKey, normText } from './normalize';
import type { Beer } from './types';

/** pg_trgm-style trigrams: each word padded with two spaces in front, one behind. */
export function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (const word of s.split(' ')) {
    if (!word) continue;
    const w = `  ${word} `;
    for (let i = 0; i < w.length - 2; i++) out.add(w.slice(i, i + 3));
  }
  return out;
}

/** 0–1 trigram similarity of two already-normalised strings. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = trigrams(a);
  const B = trigrams(b);
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/**
 * Edit distance counting a swap of two neighbouring letters as one edit
 * ("tabel" → "table"), which trigrams score badly on short words. Stops
 * early and returns max + 1 once the distance must exceed max.
 */
export function typoDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** How well one typed word matches one word of a beer: 1 exact … 0 nothing. */
function wordMatch(t: string, w: string): number {
  if (w === t) return 1;
  if (w.startsWith(t)) return 0.9;
  let typo = 0;
  if (t.length >= 4 && w.length >= 4) {
    const d = typoDistance(t, w, 2);
    if (d === 1) typo = 0.8;
    else if (d === 2 && t.length >= 7) typo = 0.7;
  }
  return Math.max(typo, similarity(t, w) * 0.85);
}

export interface SearchHit {
  beer: Beer;
  score: number;
}

const liveBeers = (beers: Iterable<Beer>) => [...beers].filter((b) => !b.merged_into);

export function searchBeers(beers: Iterable<Beer>, query: string, limit = 8): SearchHit[] {
  const q = normText(query);
  if (!q) return [];
  const qTokens = q.split(' ');
  const hits: SearchHit[] = [];
  for (const beer of liveBeers(beers)) {
    const name = normText(beer.name);
    const brewery = normText(beer.brewery);
    const hay = `${brewery} ${name}`;
    let score: number;
    if (name === q) score = 3;
    else if (name.startsWith(q)) score = 2.6;
    else if (hay.includes(q) || `${name} ${brewery}`.includes(q)) score = 2.2;
    else {
      const words = hay.split(' ');
      let tokenScore = 0;
      for (const t of qTokens) {
        let best = 0;
        for (const w of words) best = Math.max(best, wordMatch(t, w));
        tokenScore += best;
      }
      tokenScore /= qTokens.length;
      score = Math.max(tokenScore * 1.6, similarity(q, name) * 1.5, similarity(q, hay) * 1.3);
    }
    if (score >= 0.62) hits.push({ beer, score });
  }
  return hits.sort((a, b) => b.score - a.score || a.beer.name.localeCompare(b.beer.name)).slice(0, limit);
}

export interface DuplicateCheck {
  /** a beer with exactly the same normalised brewery + name: use it */
  exact: Beer | null;
  /** close enough to ask "did you mean…?" */
  similar: Beer[];
}

export function checkDuplicates(beers: Iterable<Beer>, name: string, brewery: string, limit = 3): DuplicateCheck {
  const key = beerKey(brewery, name);
  const n = normText(name);
  const bk = breweryKey(brewery);
  let exact: Beer | null = null;
  const scored: Array<{ beer: Beer; score: number }> = [];
  for (const beer of liveBeers(beers)) {
    const k = beer.beer_key || beerKey(beer.brewery, beer.name);
    if (k === key) {
      exact = beer;
      continue;
    }
    if (!n) continue;
    const nameSim = similarity(n, normText(beer.name));
    const brewSim = bk ? similarity(bk, breweryKey(beer.brewery)) : 0.5;
    if ((nameSim >= 0.6 && brewSim >= 0.45) || (nameSim >= 0.42 && brewSim >= 0.8) || nameSim >= 0.9) {
      scored.push({ beer, score: nameSim * 2 + brewSim });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return { exact, similar: scored.slice(0, limit).map((s) => s.beer) };
}

/** Brewery names for autocomplete: one spelling per brewery, most-used first. */
export function breweryNames(beers: Iterable<Beer>): string[] {
  const byKey = new Map<string, Map<string, number>>();
  for (const b of liveBeers(beers)) {
    const k = breweryKey(b.brewery);
    const spellings = byKey.get(k) ?? new Map<string, number>();
    spellings.set(b.brewery, (spellings.get(b.brewery) ?? 0) + 1);
    byKey.set(k, spellings);
  }
  return [...byKey.values()]
    .map((sp) => {
      const [name, count] = [...sp.entries()].sort((a, b) => b[1] - a[1])[0];
      const total = [...sp.values()].reduce((s, v) => s + v, 0);
      return { name, count: total || count };
    })
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .map((x) => x.name);
}
