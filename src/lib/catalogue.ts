// Per-beer facts across every log on this phone (all seasons), for the
// beer list and beer pages.
import { liveBeer, type View } from './store';
import type { Beer, Log } from './types';

export interface BeerSummary {
  beer: Beer;
  logs: Log[]; // newest first
  people: Set<string>;
  score: number | null; // mean of each person's mean
  byPerson: Record<string, number>;
  last: string;
  photoLog: Log | null; // newest log with a photo
}

export function summarise(view: View): Map<string, BeerSummary> {
  const out = new Map<string, BeerSummary>();
  for (const log of view.logs) {
    const beer = liveBeer(view.beers, log.beer_id);
    if (!beer) continue;
    let s = out.get(beer.id);
    if (!s) {
      s = { beer, logs: [], people: new Set(), score: null, byPerson: {}, last: log.drunk_at, photoLog: null };
      out.set(beer.id, s);
    }
    s.logs.push(log);
    s.people.add(log.user_id);
    if (log.drunk_at > s.last) s.last = log.drunk_at;
    if (!s.photoLog && (log.photo_path || log.local_thumb)) s.photoLog = log;
  }
  for (const s of out.values()) {
    const per = new Map<string, number[]>();
    for (const l of s.logs) per.set(l.user_id, [...(per.get(l.user_id) ?? []), l.rating]);
    for (const [uid, rs] of per) s.byPerson[uid] = rs.reduce((a, b) => a + b, 0) / rs.length;
    const means = Object.values(s.byPerson);
    s.score = means.length ? means.reduce((a, b) => a + b, 0) / means.length : null;
  }
  return out;
}
