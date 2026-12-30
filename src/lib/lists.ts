// Beer lists the group pastes in: a festival programme, a pub's tap list, a
// bottle shop's shelf. Lists come in every shape, so the parser is forgiving
// and shows its working: the person sees what it understood before saving,
// and can say "every beer is from this brewery" or "the beer comes first".
//
// Understood, one beer per line:
//   Thornbridge – Jaipur – IPA – 5.9%        (separators: – - | · : tab)
//   Jaipur IPA (Thornbridge) 5.9% £4.80      (brewery in brackets at the end)
//   Kirkstall Three Swords 4.5%              (a brewery the group already has)
//   a spreadsheet pasted in, with a header row (Brewery, Beer, Style, ABV)
// Headings ("CASK BAR"), prices, bullets, sizes and "(cask)" are left out.
import { trigrams } from './fuzzy';
import { beerKey, breweryKey, normText } from './normalize';
import { ALL_STYLES } from './styles';
import type { Beer, ListItem } from './types';

export interface ParsedBeer {
  name: string;
  brewery: string;
  style: string | null;
  abv: number | null;
  /** 1-based line of the pasted text */
  line: number;
}

export interface Parsed {
  beers: ParsedBeer[];
  /** lines with a beer but no brewery that could be worked out */
  noBrewery: ParsedBeer[];
  /** lines too long to be a beer (a name or brewery over MAX_TEXT characters) */
  tooLong: ParsedBeer[];
  /** lines repeating a beer listed earlier */
  repeats: number;
  /** lines taken as section headings */
  headings: string[];
  /** beers past the 1,000 a list can hold */
  overLimit: number;
  /** the order used for lines with both a brewery and a beer */
  order: Order;
}

export interface ParseOptions {
  /** every beer is from this brewery (a brewery's own tap list) */
  brewery?: string;
  /** which comes first on a line; worked out from the list if not given */
  order?: Order;
  /** breweries the group already has, to split "Kirkstall Three Swords" */
  knownBreweries?: Iterable<string>;
}

export type Order = 'brewery-first' | 'beer-first';

export const MAX_ITEMS = 1000;
/** the longest beer name or brewery a list item can have (as in save_beer_list) */
export const MAX_TEXT = 120;

// ---------------------------------------------------------------- styles

// How lists write styles → the app's style. Every style's own name counts too
// (ALL_STYLES), and a word here must never send a style's own name to another
// style: tests/unit/lists.test.ts checks both.
export const STYLE_WORDS: Record<string, string> = {
  // pale ales and IPAs
  pale: 'Pale Ale', apa: 'Pale Ale', 'american pale ale': 'Pale Ale', 'american pale': 'Pale Ale', 'session pale': 'Pale Ale',
  'english pale ale': 'Pale Ale', 'hazy pale': 'Hazy Pale Ale', 'ne pale': 'Hazy Pale Ale', nepa: 'Hazy Pale Ale',
  'new england pale ale': 'Hazy Pale Ale', xpa: 'Extra Pale Ale',
  'india pale ale': 'IPA', 'american ipa': 'IPA', 'ddh ipa': 'IPA', 'nz ipa': 'New Zealand IPA',
  'english india pale ale': 'English IPA', 'wc ipa': 'West Coast IPA',
  neipa: 'Hazy IPA', 'ne ipa': 'Hazy IPA', 'new england ipa': 'Hazy IPA', 'oat ipa': 'Oat Cream IPA',
  'oat cream neipa': 'Oat Cream IPA', 'fruit ipa': 'Fruited IPA', 'fruited neipa': 'Fruited IPA',
  'black india pale ale': 'Black IPA', 'cascadian dark ale': 'Black IPA', cda: 'Black IPA',
  'rye india pale ale': 'Rye IPA', ryepa: 'Rye IPA', 'wheat ipa': 'White IPA', 'belgian style ipa': 'Belgian IPA',
  'lactose ipa': 'Milkshake IPA',
  dipa: 'Double IPA', 'imperial ipa': 'Double IPA', 'ddh dipa': 'Double IPA',
  'hazy dipa': 'Hazy Double IPA', 'ne dipa': 'Hazy Double IPA', 'double neipa': 'Hazy Double IPA',
  'double new england ipa': 'Hazy Double IPA', 'hazy imperial ipa': 'Hazy Double IPA', tipa: 'Triple IPA',
  // British ales
  'ordinary bitter': 'Bitter', best: 'Best Bitter', 'premium bitter': 'Best Bitter', 'extra special bitter': 'ESB',
  'strong bitter': 'ESB', golden: 'Golden Ale', blond: 'Blonde', 'blonde ale': 'Blonde', 'blond ale': 'Blonde',
  'summer ale': 'Golden Ale', 'dark mild': 'Mild', 'light mild': 'Mild', brown: 'Brown Ale', amber: 'Amber Ale',
  red: 'Red Ale', 'irish red': 'Red Ale', 'ruby ale': 'Red Ale', 'strong ale': 'Old Ale', 'winter ale': 'Winter Warmer',
  'scottish export': 'Scottish Ale', 'wee heavy': 'Scotch Ale', barleywine: 'Barley Wine',
  // stouts and porters
  'dry stout': 'Irish Stout', 'irish dry stout': 'Irish Stout', 'export stout': 'Foreign Extra Stout',
  'choc stout': 'Chocolate Stout', 'cocoa stout': 'Chocolate Stout', 'cacao stout': 'Chocolate Stout',
  'flavored stout': 'Flavoured Stout', 'vanilla stout': 'Flavoured Stout', 'peanut butter stout': 'Flavoured Stout',
  'cherry stout': 'Flavoured Stout', 'coconut stout': 'Flavoured Stout', 'fruit stout': 'Flavoured Stout',
  'fruited stout': 'Flavoured Stout', 'golden stout': 'White Stout', 'blonde stout': 'White Stout', 'pale stout': 'White Stout',
  'sweet stout': 'Milk Stout', 'espresso stout': 'Coffee Stout', 'imperial coffee stout': 'Coffee Stout',
  'imperial pastry stout': 'Pastry Stout', 'russian imperial stout': 'Imperial Stout', ris: 'Imperial Stout',
  'ba stout': 'Barrel-Aged Stout', 'ba imperial stout': 'Barrel-Aged Stout', 'ba ris': 'Barrel-Aged Stout',
  'barrel aged imperial stout': 'Barrel-Aged Stout', 'bourbon barrel aged stout': 'Barrel-Aged Stout',
  'bourbon barrel stout': 'Barrel-Aged Stout', 'robust porter': 'Porter', 'smoked porter': 'Porter',
  'flavored porter': 'Flavoured Porter', 'coffee porter': 'Flavoured Porter', 'chocolate porter': 'Flavoured Porter',
  'vanilla porter': 'Flavoured Porter', 'plum porter': 'Flavoured Porter', 'cherry porter': 'Flavoured Porter',
  'double porter': 'Imperial Porter',
  // lagers
  'pale lager': 'Lager', 'craft lager': 'Lager', 'premium lager': 'Lager', pils: 'Pilsner', pilsener: 'Pilsner',
  'czech pils': 'Czech Pilsner', 'czech lager': 'Czech Pilsner', 'czech pale lager': 'Czech Pilsner',
  'bohemian pilsner': 'Czech Pilsner', 'bohemian pils': 'Czech Pilsner', 'german pils': 'German Pilsner',
  'german pilsener': 'German Pilsner', 'italian pils': 'Italian Pilsner', 'italian style pilsner': 'Italian Pilsner',
  'munich helles': 'Helles', zwickel: 'Kellerbier', zwickelbier: 'Kellerbier', koelsch: 'Kölsch', alt: 'Altbier',
  sticke: 'Altbier', 'amber lager': 'Vienna Lager', oktoberfest: 'Märzen', oktoberfestbier: 'Festbier',
  ipl: 'India Pale Lager', 'munich dunkel': 'Dunkel', 'black lager': 'Schwarzbier', maibock: 'Bock', 'helles bock': 'Bock',
  eisbock: 'Bock',
  // wheat
  wheat: 'Wheat Beer', 'american wheat': 'Wheat Beer', weissbier: 'Hefeweizen', weizen: 'Hefeweizen', hefe: 'Hefeweizen',
  'dunkel weizen': 'Dunkelweizen', 'dunkles weissbier': 'Dunkelweizen', 'weizen bock': 'Weizenbock', wit: 'Witbier',
  'white ale': 'Witbier', 'belgian wit': 'Witbier', 'belgian white': 'Witbier',
  // sour and wild
  'sour ale': 'Sour', 'kettle sour': 'Sour', 'fruit sour': 'Fruited Sour', 'pastry sour': 'Smoothie Sour',
  geuze: 'Gueuze', kriek: 'Fruit Lambic', framboise: 'Fruit Lambic', frambozen: 'Fruit Lambic',
  'flanders red ale': 'Flanders Red', 'flemish red': 'Flanders Red', 'flanders brown': 'Oud Bruin',
  brett: 'Wild Ale', 'brett beer': 'Wild Ale', 'mixed fermentation': 'Wild Ale', 'american wild ale': 'Wild Ale',
  // Belgian
  'belgian pale': 'Belgian Pale Ale', farmhouse: 'Saison', 'farmhouse ale': 'Saison', quad: 'Quadrupel',
  'belgian blond': 'Belgian Blonde', 'belgian strong ale': 'Belgian Strong',
  'belgian strong golden': 'Belgian Golden Strong', 'belgian strong golden ale': 'Belgian Golden Strong',
  'belgian golden strong ale': 'Belgian Golden Strong', 'golden strong ale': 'Belgian Golden Strong',
  'belgian strong dark': 'Belgian Dark Strong', 'belgian strong dark ale': 'Belgian Dark Strong',
  'belgian dark strong ale': 'Belgian Dark Strong', 'dark strong ale': 'Belgian Dark Strong',
  'belgian fruit': 'Belgian Fruit Beer',
  // the rest
  'honey ale': 'Honey Beer', rauchbier: 'Smoked Beer', 'real cider': 'Cider', 'flavoured cider': 'Fruit Cider',
  'flavored cider': 'Fruit Cider',
};
const STYLES = new Map<string, string>([
  ...ALL_STYLES.map((s) => [normText(s), s] as [string, string]),
  ...Object.entries(STYLE_WORDS).map(([k, v]) => [normText(k), v] as [string, string]),
]);
// Words that end plenty of beer names without saying the style ("Pale Rider", "Ruby Red")
const AMBIGUOUS = new Set(['pale', 'golden', 'best', 'red', 'brown', 'amber', 'blonde', 'blond', 'wheat', 'wit', 'quad', 'hefe', 'farmhouse', 'other', 'gold', 'dark', 'session']);
const NAME_ENDINGS = [...STYLES.keys()].filter((k) => !AMBIGUOUS.has(k)).sort((a, b) => b.length - a.length);

/** "Hazy Pale" → "Pale Ale": a part of a line that is only a style. */
export function styleWords(text: string): string | null {
  return STYLES.get(normText(text)) ?? null;
}

/** The style a beer's name gives away: "Jaipur IPA" → "IPA". */
export function styleFromName(name: string): string | null {
  const n = normText(name);
  const end = NAME_ENDINGS.find((k) => n === k || n.endsWith(` ${k}`));
  return end ? STYLES.get(end)! : null;
}

// ---------------------------------------------------------------- tidying

const ACRONYMS = new Set(['ipa', 'dipa', 'tipa', 'neipa', 'nepa', 'apa', 'xpa', 'esb', 'ipl', 'cda', 'ddh', 'tdh', 'dh', 'nz', 'uk', 'usa', 'ris', 'ba', 'bbl']);

/** "JAIPUR IPA" → "Jaipur IPA". Mixed-case text is left as it is. */
export function tidyCase(s: string): string {
  if (s !== s.toUpperCase() || s === s.toLowerCase()) return s;
  return s.toLowerCase().replace(/[a-z0-9’'.]+/g, (w) => (ACRONYMS.has(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
}

const BREWERY_WORDS = /\b(brewery|breweries|brewing|brewers?|brew co|brewhouse|beer co|beer company|ales|aleworks|brauerei|brasserie|brouwerij|birrificio|cerveceria|cervejaria)\b/i;
const DISPENSE = /^(cask|keg|keykeg|key keg|can|cans|canned|bottle|bottles|bottled|nitro|bib|bag in box|gravity|handpull|hand pull|cask ale)$/;
const ABV = /(?:\babv\s*:?\s*)?(\d{1,2}(?:[.,]\d{1,2})?)\s*%(?:\s*abv\b)?|\babv\s*:?\s*(\d{1,2}(?:[.,]\d{1,2})?)\b/i;
const PRICE = /£\s*\d+(?:[.,]\d{1,2})?|\b\d+(?:[.,]\d{2})?\s*(?:gbp|p)\b/gi;
const SIZE = /\b\d+(?:[.,]\d+)?\s*(?:ml|cl|ltr|litres?|l)\b|\b(?:per|a)\s+(?:pint|half|third|glass|schooner)\b|\b(?:half|third|two thirds|pint|schooner)s?\b(?=\s*$)/gi;
const BULLET = /^\s*(?:[-*•·◦▪►]+|\d{1,3}[.)])\s+/;
const SEPARATORS = /\t+|\s+[–—-]\s+|\s*[|·•]\s*|:\s+/;

function cleanPart(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:–—\-|·•"“”']+|[\s,;:–—\-|·•"“”']+$/g, '')
    .trim();
}

function readAbv(text: string): { abv: number | null; rest: string } {
  const m = text.match(ABV);
  if (!m) return { abv: null, rest: text };
  const n = Number((m[1] ?? m[2]).replace(',', '.'));
  return { abv: n >= 0 && n <= 70 ? Math.round(n * 10) / 10 : null, rest: text.replace(m[0], ' ') };
}

// ---------------------------------------------------------------- one line

interface Line {
  parts: string[];
  /** the part that came from "(…)" at the end of the line */
  paren: number;
  style: string | null;
  abv: number | null;
}

function splitLine(raw: string): Line {
  let text = raw.replace(BULLET, '');
  const a = readAbv(text);
  text = a.rest.replace(PRICE, ' ').replace(SIZE, ' ');
  // "(cask)", "(330ml)" and empty brackets say nothing about the beer
  text = text.replace(/\(\s*([^()]*)\s*\)/g, (all, inner: string) => (!cleanPart(inner) || DISPENSE.test(normText(inner)) ? ' ' : all));

  let parts = text.split(SEPARATORS);
  if (parts.length === 1 && text.includes(',')) parts = text.split(/\s*,\s*/);
  let paren = -1;
  const out: string[] = [];
  for (const [i, p] of parts.entries()) {
    const m = p.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
    if (m && cleanPart(m[1])) {
      out.push(cleanPart(m[1]));
      // brackets on the last part name the brewery ("Jaipur (Thornbridge)");
      // on an earlier one they're usually a place ("Abbeydale (Sheffield)")
      if (i === parts.length - 1 || styleWords(m[2])) {
        if (!styleWords(m[2])) paren = out.length;
        out.push(cleanPart(m[2]));
      }
    } else out.push(cleanPart(p.replace(/\([^()]*\)/g, ' ')));
  }
  parts = out.filter((p) => p && !DISPENSE.test(normText(p)) && /\p{L}/u.test(p));
  if (paren >= 0 && !parts.includes(out[paren])) paren = -1;
  else if (paren >= 0) paren = parts.indexOf(out[paren]);
  return { parts, paren, style: null, abv: a.abv };
}

/** Takes out the part that is only a style, if the line can spare it. */
function takeStyle(line: Line, need: number): Line {
  for (let i = line.parts.length - 1; i >= 0; i--) {
    const style = styleWords(line.parts[i]);
    if (style && line.parts.length - 1 >= need) {
      const parts = line.parts.filter((_, j) => j !== i);
      return { ...line, parts, style, paren: line.paren === i ? -1 : line.paren > i ? line.paren - 1 : line.paren };
    }
  }
  return line;
}

/**
 * A brewery key that also drops a trailing "Brew", "Ales", "Beer"…, so a list's
 * "Northern Monk" finds the group's "Northern Monk Brew Co". Only for spotting
 * breweries in a line; a beer's identity still uses `breweryKey`. Only words at
 * the end go: "Brew York" and "York Brewery" stay apart.
 */
export function looseBreweryKey(s: string): string {
  const k = breweryKey(s);
  return k.replace(/(?:\s+(?:brew|brewers|brewhouse|beer|beers|ales|craft|cask))+$/, '') || k;
}

function knownPrefix(text: string, known: Map<string, string>): { brewery: string; name: string } | null {
  const words = text.split(/\s+/);
  for (let n = Math.min(words.length - 1, 5); n >= 1; n--) {
    const front = words.slice(0, n).join(' ');
    const brewery = known.get(looseBreweryKey(front));
    if (brewery && normText(front)) return { brewery, name: words.slice(n).join(' ') };
  }
  return null;
}

function breweryScore(part: string, isParen: boolean, known: Map<string, string>): number {
  return (known.has(looseBreweryKey(part)) ? 3 : 0) + (BREWERY_WORDS.test(part) ? 2 : 0) + (isParen ? 2 : 0);
}

function lineToBeer(line: Line, n: number, opts: ParseOptions & { order: Order }, known: Map<string, string>): ParsedBeer | null {
  const fixed = opts.brewery?.trim() ?? '';
  const l = takeStyle(line, fixed ? 1 : 2);
  const [a, b] = l.parts;
  if (!a) return null;
  let name: string;
  let brewery: string;
  if (fixed) {
    brewery = fixed;
    name = b && breweryKey(a) === breweryKey(fixed) ? b : a;
  } else if (b) {
    const sa = breweryScore(a, l.paren === 0, known);
    const sb = breweryScore(b, l.paren === 1, known);
    const aIsBrewery = sa !== sb ? sa > sb : opts.order === 'brewery-first';
    [brewery, name] = aIsBrewery ? [a, b] : [b, a];
  } else {
    const split = knownPrefix(a, known);
    [brewery, name] = split ? [split.brewery, split.name] : ['', a];
  }
  name = tidyCase(name);
  brewery = tidyCase(brewery);
  return { name, brewery, style: l.style ?? styleFromName(name), abv: l.abv, line: n };
}

// ---------------------------------------------------------------- tables

const HEADERS: Record<string, keyof Omit<ParsedBeer, 'line'>> = {
  brewery: 'brewery', brewer: 'brewery', brewers: 'brewery', producer: 'brewery', maker: 'brewery',
  beer: 'name', name: 'name', 'beer name': 'name', product: 'name', beers: 'name',
  style: 'style', type: 'style', 'beer style': 'style',
  abv: 'abv', 'abv %': 'abv', strength: 'abv', alcohol: 'abv',
};

function headerOf(cells: string[]): Map<number, keyof Omit<ParsedBeer, 'line'>> | null {
  const map = new Map<number, keyof Omit<ParsedBeer, 'line'>>();
  cells.forEach((c, i) => {
    const f = HEADERS[normText(c)];
    if (f && ![...map.values()].includes(f)) map.set(i, f);
  });
  return [...map.values()].includes('name') && map.size >= 2 ? map : null;
}

/** One CSV row, with "quoted, fields" and "" for a quote. */
export function csvRow(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && !cur.trim()) quoted = true;
    else if (ch === ',') {
      cells.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

// ---------------------------------------------------------------- the list

export function parseList(text: string, opts: ParseOptions = {}): Parsed {
  const lines = text
    .split(/\r?\n/)
    .map((raw, i) => ({ raw: raw.replace(/\s+$/, ''), n: i + 1 }))
    .filter((l) => l.raw.trim() && !/^\s*(#|\/\/)/.test(l.raw));
  const known = new Map<string, string>();
  for (const b of opts.knownBreweries ?? []) if (normText(b) && !known.has(looseBreweryKey(b))) known.set(looseBreweryKey(b), b);

  // a spreadsheet: tab-separated, or CSV with a header row
  const tabbed = lines.filter((l) => l.raw.includes('\t')).length >= Math.max(1, lines.length / 2);
  const firstCells = lines[0] ? (tabbed ? lines[0].raw.split('\t') : csvRow(lines[0].raw)) : [];
  const header = lines[0] && (tabbed || lines[0].raw.includes(',')) ? headerOf(firstCells) : null;

  let rows: Array<{ n: number; beer: ParsedBeer | null; heading?: string }>;
  let order: Order = opts.order ?? 'brewery-first';
  if (header) {
    rows = lines.slice(1).map(({ raw, n }) => {
      const cells = tabbed ? raw.split('\t') : csvRow(raw);
      const get = (f: string) => {
        const i = [...header.entries()].find(([, v]) => v === f)?.[0];
        return i == null ? '' : cleanPart(cells[i] ?? '');
      };
      const name = tidyCase(get('name'));
      const styleCell = get('style');
      const abvCell = get('abv');
      const abv = abvCell ? readAbv(/%|abv/i.test(abvCell) ? abvCell : `${abvCell}%`).abv : null;
      const brewery = tidyCase(get('brewery') || opts.brewery?.trim() || '');
      return {
        n,
        beer: name ? { name, brewery, style: styleWords(styleCell) ?? styleFromName(styleCell) ?? styleFromName(name), abv, line: n } : null,
      };
    });
  } else {
    const split = lines.map(({ raw, n }) => ({ n, raw, line: splitLine(raw) }));
    const withAbv = split.filter((s) => s.line.abv != null).length;
    // which comes first: lines where only one of the two looks like a brewery say
    if (!opts.order) {
      let first = 0;
      let second = 0;
      for (const { line } of split) {
        const l = takeStyle(line, 2);
        if (l.parts.length < 2) continue;
        // brackets are one line's way of naming the brewery ("Jaipur (Thornbridge)"), not the list's order
        const [sa, sb] = [breweryScore(l.parts[0], false, known), breweryScore(l.parts[1], false, known)];
        if (sa > sb) first++;
        else if (sb > sa) second++;
      }
      order = second > first ? 'beer-first' : 'brewery-first';
    }
    const o = { ...opts, order };
    // learn breweries from the clear lines, to split the run-together ones
    for (const s of split) {
      const b = lineToBeer(s.line, s.n, o, known);
      if (b?.brewery && s.line.parts.length >= 2 && !known.has(looseBreweryKey(b.brewery))) known.set(looseBreweryKey(b.brewery), b.brewery);
    }
    rows = split.map(({ n, raw, line }) => {
      const onlyWords = line.parts.length === 1 && line.abv == null && !styleWords(line.parts[0]);
      // a festival list gives every beer an ABV, so a bare line is a heading ("CASK BAR", "Bar 2:")
      if (onlyWords && (/:\s*$/.test(raw) || withAbv >= split.length / 2) && !knownPrefix(line.parts[0], known)) {
        return { n, beer: null, heading: cleanPart(raw) };
      }
      return { n, beer: lineToBeer(line, n, o, known) };
    });
  }

  const out: Parsed = { beers: [], noBrewery: [], tooLong: [], repeats: 0, headings: [], overLimit: 0, order };
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.heading) out.headings.push(r.heading);
    const b = r.beer;
    if (!b) continue;
    if (!b.brewery) {
      out.noBrewery.push(b);
      continue;
    }
    // the database refuses these, and would refuse the whole list with them
    if (b.name.length > MAX_TEXT || b.brewery.length > MAX_TEXT) {
      out.tooLong.push(b);
      continue;
    }
    const key = beerKey(b.brewery, b.name);
    if (seen.has(key)) out.repeats++;
    else if (out.beers.length >= MAX_ITEMS) out.overLimit++;
    else {
      seen.add(key);
      out.beers.push(b);
    }
  }
  return out;
}

/** A list as text to edit, in the form `parseList` reads back. */
export function listToText(items: Array<Pick<ListItem, 'name' | 'brewery' | 'style' | 'abv'>>): string {
  return items.map((i) => [i.brewery, i.name, i.style, i.abv == null ? null : `${i.abv}%`].filter(Boolean).join(' – ')).join('\n');
}

// ---------------------------------------------------------------- matching

export interface ItemMatch {
  /** the group's beer with the same brewery + name */
  beer: Beer | null;
  /** a group beer that is probably the same one, typed differently */
  maybe: Beer | null;
}

/**
 * Matches list items to the group's beers. Make one per set of beers and use
 * it for every list: the beers are indexed once (on the first item with no
 * exact match), and each list's answer is kept until the beers change.
 */
export function beerMatcher(beers: Iterable<Beer>): (items: ListItem[]) => ItemMatch[] {
  const live = [...beers].filter((b) => !b.merged_into);
  const byKey = new Map(live.map((b) => [b.beer_key || beerKey(b.brewery, b.name), b]));
  // name trigrams, and which beers have each one: only beers sharing a trigram with an item can be like it
  let index: { names: Set<string>[]; breweries: Array<Set<string> | undefined>; postings: Map<string, number[]> } | null = null;
  const prepare = () => {
    const names = live.map((b) => trigrams(normText(b.name)));
    const postings = new Map<string, number[]>();
    names.forEach((set, i) => {
      for (const t of set) {
        const p = postings.get(t);
        if (p) p.push(i);
        else postings.set(t, [i]);
      }
    });
    return { names, breweries: [] as Array<Set<string> | undefined>, postings };
  };
  const jaccard = (A: Set<string>, B: Set<string>) => {
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const t of A) if (B.has(t)) inter++;
    return inter / (A.size + B.size - inter);
  };
  const one = (item: ListItem): ItemMatch => {
    const exact = byKey.get(item.beer_key || beerKey(item.brewery, item.name)) ?? null;
    if (exact) return { beer: exact, maybe: null };
    index ??= prepare();
    const name = trigrams(normText(item.name));
    const shared = new Map<number, number>();
    for (const t of name) for (const i of index.postings.get(t) ?? []) shared.set(i, (shared.get(i) ?? 0) + 1);
    const brewery = trigrams(breweryKey(item.brewery));
    let best: { i: number; score: number } | null = null;
    for (const [i, inter] of shared) {
      const ns = inter / (name.size + index.names[i].size - inter);
      if (ns < 0.42) continue;
      const bs = jaccard(brewery, (index.breweries[i] ??= trigrams(breweryKey(live[i].brewery))));
      if ((ns >= 0.6 && bs >= 0.45) || bs >= 0.8) {
        const score = ns * 2 + bs;
        // the best score wins; on a tie, the beer that comes first
        if (!best || score > best.score || (score === best.score && i < best.i)) best = { i, score };
      }
    }
    return { beer: null, maybe: best ? live[best.i] : null };
  };
  const answers = new WeakMap<ListItem[], ItemMatch[]>();
  return (items) => {
    let found = answers.get(items);
    if (!found) answers.set(items, (found = items.map(one)));
    return found;
  };
}

/** Which list items the group already has, exactly or probably. */
export function matchItems(items: ListItem[], beers: Iterable<Beer>): ItemMatch[] {
  return beerMatcher(beers)(items);
}
