// Every number in the app comes from here. Pure functions over the synced
// data (plus logs still uploading), so the same inputs always give the same
// leaderboard on every phone.
import { breweryKey } from './normalize';
import { dayKeyLabel, pintsText } from './format';
import { isAlcoholFree, isCider, PINT_ML, styleFamily, units } from './styles';
import { addDays, beerDayKey, calendarDayKey, dayOfWeek, daysBetween, localParts, weekStart } from './time';
import type { Beer, Log, Profile, Settings, Venue } from './types';

export type Season = 'challenge' | 'practice';

export type Ineligible = 'no_photo' | 'cider' | 'alcohol_free' | 'too_small';

export const INELIGIBLE_TEXT: Record<Ineligible, string> = {
  no_photo: 'no photo',
  cider: 'ciders don’t count',
  alcohol_free: 'alcohol-free doesn’t count',
  too_small: 'measure too small',
};

/** Why a log doesn't count toward unique totals (null = it counts). */
export function ruleCheck(log: Pick<Log, 'photo_path' | 'volume_ml'>, beer: Beer | undefined, s: Settings): Ineligible | null {
  if (s.photo_required && !log.photo_path) return 'no_photo';
  if (!s.count_cider && isCider(beer?.style)) return 'cider';
  if (!s.count_alcohol_free && isAlcoholFree(beer?.abv)) return 'alcohol_free';
  if (log.volume_ml < s.min_volume_ml) return 'too_small';
  return null;
}

export function inSeason(drunkAt: string, s: Settings, season: Season): boolean {
  const t = Date.parse(drunkAt);
  const start = Date.parse(s.starts_at);
  return season === 'practice' ? t < start : t >= start && t < Date.parse(s.ends_at);
}

export function currentSeason(s: Settings, now = Date.now()): Season {
  return now < Date.parse(s.starts_at) ? 'practice' : 'challenge';
}

/** What Stats and the map say for a season with nothing logged in it. From the start until the first log, the
 *  challenge has started: it says nothing's been logged yet, never that it hasn't begun. The day is the group's. */
export function emptySeason(s: Settings, season: Season, now = Date.now()): { title: string; body: string } {
  if (season === 'practice') return { title: 'No practice logs', body: 'Logs from before the start show here.' };
  const day = dayKeyLabel(calendarDayKey(new Date(s.starts_at), s.timezone));
  return now < Date.parse(s.starts_at)
    ? { title: 'The challenge hasn’t started yet', body: `Counting starts ${day}.` }
    : { title: 'Nothing logged yet', body: `Counting started ${day}.` };
}

export interface Enriched {
  log: Log;
  beer: Beer;
  dayKey: string; // beer day (04:00–04:00)
  hour: number; // clock hour 0–23
  minute: number;
  dow: number; // 0 = Monday (of the beer day)
  eligible: boolean;
  reason: Ineligible | null;
  units: number;
  pints: number; // pints’ worth: volume ÷ 568 ml
}

export interface PersonStats {
  profile: Profile;
  drinks: number; // logs
  pints: number; // pints’ worth
  uniques: number;
  firstFinds: number;
  exclusives: number;
  units: number;
  avgRating: number | null;
  ratingHist: number[]; // index 0 = rating 1
  daysActive: number;
  bestStreak: number;
  currentStreak: number;
  lastLog: string | null;
  spendPence: number;
  favouriteFamily: string | null;
}

export interface BeerScore {
  beer: Beer;
  score: number; // mean of each person's mean rating
  raters: number;
  logs: number;
  byPerson: Record<string, number>;
  spread: number; // highest person mean − lowest
}

export interface Pace {
  target: number;
  uniques: number;
  totalDays: number;
  elapsedDays: number;
  remainingDays: number;
  expectedNow: number;
  ahead: number;
  ratePerDay: number;
  projected: number;
  neededPerDay: number;
  started: boolean;
  finished: boolean;
}

export interface VenueStat {
  venue: Venue;
  drinks: number;
  pints: number;
  uniques: number;
  avgRating: number;
  days: number;
  lastVisit: string;
}

export interface Stats {
  season: Season;
  tz: string;
  enriched: Enriched[]; // in season, oldest first
  groupUniques: number;
  firstFind: Map<string, Enriched>; // beer id → the log that brought it to the group
  uniqueNumber: Map<string, number>; // log id → its "#N" in the group count
  people: PersonStats[];
  pace: Pace | null;
  cumulative: Array<{ day: string; value: number }>;
  dayLabels: string[];
  weekly: Array<{ week: string; byPerson: Record<string, number> }>;
  // pints’ worth by beer day of the week, clock hour and day, per person or for everyone
  dow: Array<Record<string, number>>;
  hours: Array<Record<string, number>>;
  dowHour: number[][];
  calendar: Map<string, number>;
  families: Array<{ family: string; uniques: number; avgScore: number | null }>;
  beerScores: BeerScore[];
  venues: VenueStat[];
  breweries: Array<{ brewery: string; uniques: number; drinks: number; pints: number; avgScore: number | null }>;
  abvBins: Array<{ label: string; short: string; count: number }>;
  totalUnits: number;
  totalSpend: number;
  pricedPints: number;
  facts: Array<{ label: string; value: string; detail?: string }>;
}

const DAY_MS = 86_400_000;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function resolve(beers: Record<string, Beer>, id: string): Beer | undefined {
  let b = beers[id];
  for (let i = 0; b?.merged_into && i < 20; i++) b = beers[b.merged_into];
  return b;
}

export interface StatsInput {
  settings: Settings;
  profiles: Profile[];
  beers: Record<string, Beer>;
  venues: Record<string, Venue>;
  logs: Log[];
  season: Season;
  now?: Date;
}

export function enrich(input: StatsInput): Enriched[] {
  const { settings: s, beers, season } = input;
  const tz = s.timezone;
  const out: Enriched[] = [];
  for (const log of input.logs) {
    if (log.deleted_at || !inSeason(log.drunk_at, s, season)) continue;
    const beer = resolve(beers, log.beer_id);
    if (!beer) continue;
    const at = new Date(log.drunk_at);
    const dayKey = beerDayKey(at, tz);
    const reason = ruleCheck(log, beer, s);
    const lp = localParts(at, tz);
    out.push({
      log,
      beer,
      dayKey,
      hour: lp.hour,
      minute: lp.minute,
      dow: dayOfWeek(dayKey),
      eligible: reason === null,
      reason,
      units: units(log.volume_ml, beer.abv),
      pints: log.volume_ml / PINT_ML,
    });
  }
  out.sort(
    (a, b) =>
      a.log.drunk_at.localeCompare(b.log.drunk_at) ||
      a.log.created_at.localeCompare(b.log.created_at) ||
      a.log.id.localeCompare(b.log.id),
  );
  return out;
}

function streaks(days: string[], today: string): { best: number; current: number } {
  const sorted = [...new Set(days)].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const last = sorted[sorted.length - 1];
  const current = last && daysBetween(last, today) <= 1 ? run : 0;
  return { best, current };
}

export function computeStats(input: StatsInput): Stats {
  const { settings: s, profiles, season } = input;
  const now = input.now ?? new Date();
  const tz = s.timezone;
  const enriched = enrich(input);
  const today = beerDayKey(now, tz);

  // ---- uniques and first finds
  const firstFind = new Map<string, Enriched>();
  const uniqueNumber = new Map<string, number>();
  const personBeers = new Map<string, Set<string>>();
  const personNewDays = new Map<string, string[]>();
  const drinkersOf = new Map<string, Set<string>>();
  for (const e of enriched) {
    if (!e.eligible) continue;
    const uid = e.log.user_id;
    if (!firstFind.has(e.beer.id)) {
      firstFind.set(e.beer.id, e);
      uniqueNumber.set(e.log.id, firstFind.size);
    }
    const mine = personBeers.get(uid) ?? new Set<string>();
    if (!mine.has(e.beer.id)) {
      mine.add(e.beer.id);
      const days = personNewDays.get(uid) ?? [];
      days.push(e.dayKey);
      personNewDays.set(uid, days);
    }
    personBeers.set(uid, mine);
    const who = drinkersOf.get(e.beer.id) ?? new Set<string>();
    who.add(uid);
    drinkersOf.set(e.beer.id, who);
  }

  // ---- ratings per beer: mean of each person's mean
  const ratingsByBeer = new Map<string, Map<string, number[]>>();
  for (const e of enriched) {
    const per = ratingsByBeer.get(e.beer.id) ?? new Map<string, number[]>();
    per.set(e.log.user_id, [...(per.get(e.log.user_id) ?? []), e.log.rating]);
    ratingsByBeer.set(e.beer.id, per);
  }
  const beerScores: BeerScore[] = [];
  const logsPerBeer = new Map<string, number>();
  const beerById = new Map<string, Beer>();
  for (const e of enriched) {
    logsPerBeer.set(e.beer.id, (logsPerBeer.get(e.beer.id) ?? 0) + 1);
    beerById.set(e.beer.id, e.beer);
  }
  for (const [beerId, per] of ratingsByBeer) {
    const byPerson: Record<string, number> = {};
    for (const [uid, rs] of per) byPerson[uid] = mean(rs)!;
    const ms = Object.values(byPerson);
    beerScores.push({
      beer: beerById.get(beerId)!,
      score: mean(ms)!,
      raters: ms.length,
      logs: logsPerBeer.get(beerId) ?? 0,
      byPerson,
      spread: Math.max(...ms) - Math.min(...ms),
    });
  }
  beerScores.sort((a, b) => b.score - a.score || b.raters - a.raters || b.logs - a.logs || a.beer.name.localeCompare(b.beer.name));
  const scoreOf = new Map(beerScores.map((b) => [b.beer.id, b.score]));

  // ---- people
  const people: PersonStats[] = profiles.map((profile) => {
    const mine = enriched.filter((e) => e.log.user_id === profile.id);
    const ratings = mine.map((e) => e.log.rating);
    const hist = Array.from({ length: 10 }, (_, i) => ratings.filter((r) => r === i + 1).length);
    const famCount = new Map<string, number>();
    for (const e of mine) famCount.set(styleFamily(e.beer.style), (famCount.get(styleFamily(e.beer.style)) ?? 0) + 1);
    const fav = [...famCount.entries()].sort((a, b) => b[1] - a[1])[0];
    const st = streaks(personNewDays.get(profile.id) ?? [], today);
    const beersHad = personBeers.get(profile.id) ?? new Set<string>();
    return {
      profile,
      drinks: mine.length,
      pints: mine.reduce((sum, e) => sum + e.pints, 0),
      uniques: beersHad.size,
      firstFinds: [...firstFind.values()].filter((e) => e.log.user_id === profile.id).length,
      exclusives: [...beersHad].filter((b) => drinkersOf.get(b)?.size === 1).length,
      units: mine.reduce((sum, e) => sum + e.units, 0),
      avgRating: mean(ratings),
      ratingHist: hist,
      daysActive: new Set(mine.map((e) => e.dayKey)).size,
      bestStreak: st.best,
      currentStreak: st.current,
      lastLog: mine.length ? mine[mine.length - 1].log.drunk_at : null,
      spendPence: mine.reduce((sum, e) => sum + (e.log.price_pence ?? 0), 0),
      favouriteFamily: fav ? fav[0] : null,
    };
  });
  // first finds add up to the group total, so they rank the leaderboard
  people.sort((a, b) => b.firstFinds - a.firstFinds || b.uniques - a.uniques || b.pints - a.pints);

  // ---- pace and the cumulative line
  let pace: Pace | null = null;
  const cumulative: Array<{ day: string; value: number }> = [];
  const dayLabels: string[] = [];
  const findsByDay = new Map<string, number>();
  for (const e of firstFind.values()) findsByDay.set(e.dayKey, (findsByDay.get(e.dayKey) ?? 0) + 1);

  if (season === 'challenge') {
    const startKey = calendarDayKey(new Date(s.starts_at), tz);
    const endKey = calendarDayKey(new Date(s.ends_at), tz);
    const totalDays = Math.max(1, daysBetween(startKey, endKey));
    const elapsedMs = now.getTime() - Date.parse(s.starts_at);
    const elapsedDays = Math.min(Math.max(elapsedMs / DAY_MS, 0), totalDays);
    const remainingDays = Math.max(totalDays - elapsedDays, 0);
    const uniques = firstFind.size;
    const expectedNow = (s.target * elapsedDays) / totalDays;
    const ratePerDay = elapsedDays > 0 ? uniques / Math.max(elapsedDays, 1) : 0;
    pace = {
      target: s.target,
      uniques,
      totalDays,
      elapsedDays,
      remainingDays,
      expectedNow,
      ahead: uniques - expectedNow,
      ratePerDay,
      projected: Math.round(ratePerDay * totalDays),
      neededPerDay: remainingDays > 0 ? Math.max(s.target - uniques, 0) / Math.max(remainingDays, 1) : 0,
      started: elapsedMs >= 0,
      finished: elapsedDays >= totalDays,
    };
    const lastIndex = Math.min(Math.floor(elapsedDays), totalDays - 1);
    let running = 0;
    // finds on beer days before the start (00:00–04:00 on day one) count on day one
    for (const [d, n] of findsByDay) if (d < startKey) running += n;
    for (let i = 0; i <= lastIndex; i++) {
      const key = addDays(startKey, i);
      running += findsByDay.get(key) ?? 0;
      cumulative.push({ day: key, value: running });
    }
    for (let i = 0; i < totalDays; i++) dayLabels.push(addDays(startKey, i));
  } else if (enriched.length) {
    const first = enriched[0].dayKey;
    const last = today > enriched[enriched.length - 1].dayKey ? today : enriched[enriched.length - 1].dayKey;
    let running = 0;
    for (let d = first, i = 0; d <= last && i < 400; d = addDays(d, 1), i++) {
      running += findsByDay.get(d) ?? 0;
      cumulative.push({ day: d, value: running });
      dayLabels.push(d);
    }
  }

  // ---- weekly finds by person
  const weeklyMap = new Map<string, Record<string, number>>();
  for (const e of firstFind.values()) {
    const w = weekStart(e.dayKey);
    const row = weeklyMap.get(w) ?? {};
    row[e.log.user_id] = (row[e.log.user_id] ?? 0) + 1;
    weeklyMap.set(w, row);
  }
  const weekly: Stats['weekly'] = [];
  if (cumulative.length) {
    for (let w = weekStart(cumulative[0].day); w <= weekStart(cumulative[cumulative.length - 1].day); w = addDays(w, 7)) {
      weekly.push({ week: w, byPerson: weeklyMap.get(w) ?? {} });
    }
  }

  // ---- when
  const dow = Array.from({ length: 7 }, () => ({}) as Record<string, number>);
  const hours = Array.from({ length: 24 }, () => ({}) as Record<string, number>);
  const dowHour = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  const calendar = new Map<string, number>();
  for (const e of enriched) {
    const u = e.log.user_id;
    dow[e.dow][u] = (dow[e.dow][u] ?? 0) + e.pints;
    hours[e.hour][u] = (hours[e.hour][u] ?? 0) + e.pints;
    dowHour[e.dow][e.hour] += e.pints;
    calendar.set(e.dayKey, (calendar.get(e.dayKey) ?? 0) + e.pints);
  }

  // ---- styles, breweries, venues
  const famUniques = new Map<string, Set<string>>();
  for (const e of firstFind.values()) {
    const f = styleFamily(e.beer.style);
    famUniques.set(f, (famUniques.get(f) ?? new Set()).add(e.beer.id));
  }
  const families = [...famUniques.entries()]
    .map(([family, set]) => ({
      family,
      uniques: set.size,
      avgScore: mean([...set].map((id) => scoreOf.get(id)).filter((x): x is number => x != null)),
    }))
    .sort((a, b) => b.uniques - a.uniques);

  const brewMap = new Map<string, { brewery: string; ids: Set<string>; drinks: number; pints: number }>();
  for (const e of enriched) {
    const k = breweryKey(e.beer.brewery);
    const row = brewMap.get(k) ?? { brewery: e.beer.brewery, ids: new Set<string>(), drinks: 0, pints: 0 };
    row.drinks += 1;
    row.pints += e.pints;
    if (firstFind.has(e.beer.id)) row.ids.add(e.beer.id);
    brewMap.set(k, row);
  }
  const breweries = [...brewMap.values()]
    .map((b) => ({
      brewery: b.brewery,
      uniques: b.ids.size,
      drinks: b.drinks,
      pints: b.pints,
      avgScore: mean([...b.ids].map((id) => scoreOf.get(id)).filter((x): x is number => x != null)),
    }))
    .sort((a, b) => b.uniques - a.uniques || b.pints - a.pints);

  const venueMap = new Map<string, { drinks: number; pints: number; ratings: number[]; days: Set<string>; last: string; uniques: number }>();
  for (const e of enriched) {
    if (!e.log.venue_id) continue;
    const row = venueMap.get(e.log.venue_id) ?? { drinks: 0, pints: 0, ratings: [], days: new Set<string>(), last: '', uniques: 0 };
    row.drinks += 1;
    row.pints += e.pints;
    row.ratings.push(e.log.rating);
    row.days.add(e.dayKey);
    if (e.log.drunk_at > row.last) row.last = e.log.drunk_at;
    venueMap.set(e.log.venue_id, row);
  }
  for (const e of firstFind.values()) {
    const row = e.log.venue_id ? venueMap.get(e.log.venue_id) : undefined;
    if (row) row.uniques += 1;
  }
  const venues: VenueStat[] = [];
  for (const [id, r] of venueMap) {
    const venue = input.venues[id];
    if (!venue) continue;
    venues.push({ venue, drinks: r.drinks, pints: r.pints, uniques: r.uniques, avgRating: mean(r.ratings)!, days: r.days.size, lastVisit: r.last });
  }
  venues.sort((a, b) => b.pints - a.pints || b.uniques - a.uniques);

  // ---- strength
  // `short` labels the axis (a column is ~35 px wide on a phone); `label` is
  // the full band for the tooltip and the table.
  const bins = [
    { label: '0.5% or less', short: 'AF', max: 0.5 },
    { label: '0.6–3.4%', short: '<3.5', max: 3.45 },
    { label: '3.5–3.9%', short: '3.5', max: 3.95 },
    { label: '4–4.4%', short: '4', max: 4.45 },
    { label: '4.5–4.9%', short: '4.5', max: 4.95 },
    { label: '5–5.9%', short: '5', max: 5.95 },
    { label: '6–6.9%', short: '6', max: 6.95 },
    { label: '7–8.9%', short: '7', max: 8.95 },
    { label: '9% or more', short: '9+', max: Infinity },
  ];
  const abvBins = bins.map((b) => ({ label: b.label, short: b.short, count: 0 }));
  for (const e of firstFind.values()) {
    if (e.beer.abv == null) continue;
    const i = bins.findIndex((b) => e.beer.abv! <= b.max);
    abvBins[i].count += 1;
  }

  // ---- totals and fun facts
  const totalUnits = enriched.reduce((sum, e) => sum + e.units, 0);
  const priced = enriched.filter((e) => e.log.price_pence != null);
  const totalSpend = priced.reduce((sum, e) => sum + (e.log.price_pence ?? 0), 0);
  const pricedPints = priced.reduce((sum, e) => sum + e.pints, 0);
  const facts = funFacts({ enriched, firstFind, profiles, beerScores, venues, priced, findsByDay });

  return {
    season,
    tz,
    enriched,
    groupUniques: firstFind.size,
    firstFind,
    uniqueNumber,
    people,
    pace,
    cumulative,
    dayLabels,
    weekly,
    dow,
    hours,
    dowHour,
    calendar,
    families,
    beerScores,
    venues,
    breweries,
    abvBins,
    totalUnits,
    totalSpend,
    pricedPints,
    facts,
  };
}

function funFacts(x: {
  enriched: Enriched[];
  firstFind: Map<string, Enriched>;
  profiles: Profile[];
  beerScores: BeerScore[];
  venues: VenueStat[];
  priced: Enriched[];
  findsByDay: Map<string, number>;
}): Stats['facts'] {
  const facts: Stats['facts'] = [];
  const name = (id: string) => x.profiles.find((p) => p.id === id)?.display_name ?? 'Someone';
  const dayLabel = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  };

  // Sums are in ml (whole numbers), so “more than a pint” is exact.
  const session = new Map<string, number>();
  for (const e of x.enriched) {
    const k = `${e.log.user_id}|${e.dayKey}`;
    session.set(k, (session.get(k) ?? 0) + e.log.volume_ml);
  }
  const big = [...session.entries()].sort((a, b) => b[1] - a[1])[0];
  if (big && big[1] > PINT_ML) {
    const [uid, day] = big[0].split('|');
    facts.push({ label: 'Biggest session', value: pintsText(big[1] / PINT_ML), detail: `${name(uid)}, ${dayLabel(day)}` });
  }

  const bestDay = [...x.findsByDay.entries()].sort((a, b) => b[1] - a[1])[0];
  if (bestDay && bestDay[1] > 1) facts.push({ label: 'Best day for new beers', value: `${bestDay[1]} new`, detail: dayLabel(bestDay[0]) });

  // the most drunk of the beers had more than once
  const counts = new Map<string, { n: number; ml: number; e: Enriched }>();
  for (const e of x.enriched) {
    const c = counts.get(e.beer.id);
    counts.set(e.beer.id, { n: (c?.n ?? 0) + 1, ml: (c?.ml ?? 0) + e.log.volume_ml, e });
  }
  const loyal = [...counts.values()].filter((c) => c.n > 1).sort((a, b) => b.ml - a.ml || b.n - a.n)[0];
  if (loyal) facts.push({ label: 'Most drunk beer', value: loyal.e.beer.name, detail: pintsText(loyal.ml / PINT_ML) });

  if (x.venues[0]) facts.push({ label: 'Second home', value: x.venues[0].venue.name, detail: pintsText(x.venues[0].pints) });

  const daytime = x.enriched
    .filter((e) => e.hour >= 4)
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute))[0];
  if (daytime && daytime.hour < 15) {
    facts.push({
      label: 'Earliest pint',
      value: `${String(daytime.hour).padStart(2, '0')}:${String(daytime.minute).padStart(2, '0')}`,
      detail: `${name(daytime.log.user_id)} — ${daytime.beer.name}`,
    });
  }

  const strongest = [...x.firstFind.values()].filter((e) => e.beer.abv != null).sort((a, b) => b.beer.abv! - a.beer.abv!)[0];
  if (strongest) facts.push({ label: 'Strongest beer', value: `${strongest.beer.abv!.toFixed(1)}%`, detail: strongest.beer.name });

  if (x.enriched.length >= 10) {
    const ml = (es: Enriched[]) => es.reduce((sum, e) => sum + e.log.volume_ml, 0);
    const weekend = ml(x.enriched.filter((e) => e.dow >= 4));
    facts.push({ label: 'Fri–Sun share', value: `${Math.round((weekend / ml(x.enriched)) * 100)}%`, detail: 'of all pints' });
  }

  const days = [...x.findsByDay.keys()].sort();
  let gap = 0;
  let gapFrom = '';
  for (let i = 1; i < days.length; i++) {
    const g = daysBetween(days[i - 1], days[i]) - 1;
    if (g > gap) {
      gap = g;
      gapFrom = days[i - 1];
    }
  }
  if (gap >= 2) facts.push({ label: 'Longest drought', value: `${gap} days`, detail: `with no new beer, after ${dayLabel(gapFrom)}` });

  const pricey = [...x.priced].sort((a, b) => b.log.price_pence! / b.log.volume_ml - a.log.price_pence! / a.log.volume_ml)[0];
  if (pricey) {
    const perPint = (pricey.log.price_pence! / pricey.log.volume_ml) * PINT_ML;
    facts.push({ label: 'Priciest pour', value: `£${(perPint / 100).toFixed(2)}/pint`, detail: pricey.beer.name });
  }
  return facts;
}

/** What logging this beer now would mean, for the banner on the log screen. */
export function previewLog(opts: {
  stats: Stats;
  beerId: string | null;
  userId: string;
  reason: Ineligible | null;
  season: Season;
}): { kind: 'group' | 'personal' | 'repeat' | 'ineligible' | 'practice'; number?: number; text: string } {
  const { stats, beerId, userId, reason, season } = opts;
  const groupHad = beerId ? stats.firstFind.has(beerId) : false;
  const iHad = beerId
    ? stats.enriched.some((e) => e.eligible && e.beer.id === beerId && e.log.user_id === userId)
    : false;
  // A rule-breaking log only matters if the beer would have been new to
  // someone; for a repeat it changes nothing.
  if (reason && (!groupHad || !iHad)) return { kind: 'ineligible', text: `Won’t count: ${INELIGIBLE_TEXT[reason]}` };
  if (!groupHad) {
    const n = stats.groupUniques + 1;
    return season === 'practice'
      ? { kind: 'practice', number: n, text: `New for the group: practice #${n} (counting starts on day one)` }
      : { kind: 'group', number: n, text: `New for the group: beer #${n}!` };
  }
  if (!iHad) return { kind: 'personal', text: 'New for you (the group already has it)' };
  return { kind: 'repeat', text: 'A repeat: adds to your pints’ worth' };
}
