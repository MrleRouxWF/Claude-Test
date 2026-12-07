// Starter lists shipped with the app (src/data/starterLists.ts): read-only
// lists the group can look through from day one, offline. They live only on
// the phone, never in the database, and are shown beside the group's own
// lists with the same screens. Their ids start with "starter-".
import { STARTER_SOURCES, type StarterSource } from '../data/starterLists';
import { MAX_TEXT } from './lists';
import { beerKey } from './normalize';
import { ALL_STYLES } from './styles';
import type { BeerList, ListItem } from './types';

export const STARTER_PREFIX = 'starter-';
export const isStarter = (list: Pick<BeerList, 'id'> | null | undefined) => !!list && list.id.startsWith(STARTER_PREFIX);

/** Shown on every starter list, and when logging from one. */
export const STARTER_CAVEAT =
  'Put together from general knowledge, not an official source, so a few beers may have changed or stopped. ABVs are given only where well known, and can differ between cask, keg and bottle: check the pump clip or can.';

export interface StarterProblem {
  line: number;
  text: string;
  problem: string;
}

/**
 * Reads "Brewery | Beer | Style | ABV" lines (style and ABV may be empty).
 * Strict, unlike pasted lists: a line that doesn't fit is reported, not guessed.
 */
export function readStarter(text: string): { items: ListItem[]; problems: StarterProblem[] } {
  const items: ListItem[] = [];
  const problems: StarterProblem[] = [];
  const seen = new Set<string>();
  text.split('\n').forEach((raw, i) => {
    const line = i + 1;
    const t = raw.trim();
    if (!t || t.startsWith('#')) return;
    const bad = (problem: string) => problems.push({ line, text: t, problem });
    const parts = t.split('|').map((p) => p.trim());
    if (parts.length !== 4) return bad('needs four parts: Brewery | Beer | Style | ABV');
    const [brewery, name, style, abvText] = parts;
    if (!brewery || !name) return bad('needs a brewery and a beer');
    if (brewery.length > MAX_TEXT || name.length > MAX_TEXT) return bad('brewery or beer too long');
    if (style && !ALL_STYLES.includes(style)) return bad(`“${style}” isn’t one of the app’s styles`);
    let abv: number | null = null;
    if (abvText) {
      if (!/^\d{1,2}(\.\d)?$/.test(abvText)) return bad('ABV must be a number like 4.5');
      abv = Number(abvText);
      if (abv > 70) return bad('ABV must be between 0 and 70');
    }
    const key = beerKey(brewery, name);
    if (seen.has(key)) return bad('listed twice');
    seen.add(key);
    items.push({ pos: items.length, name, brewery, style: style || null, abv, beer_key: key });
  });
  return { items, problems };
}

function toList(source: StarterSource): BeerList {
  const { items } = readStarter(source.text);
  return {
    id: STARTER_PREFIX + source.slug,
    name: source.name,
    note: source.note,
    item_count: items.length,
    created_by: null,
    updated_by: null,
    created_at: '2026-12-07T00:00:00Z',
    updated_at: '2026-12-07T00:00:00Z',
    deleted_at: null,
    items,
  };
}

let cached: BeerList[] | null = null;
/** The starter lists, read once. */
export function starterLists(): BeerList[] {
  cached ??= STARTER_SOURCES.map(toList);
  return cached;
}

export const starterList = (id: string) => starterLists().find((l) => l.id === id);
