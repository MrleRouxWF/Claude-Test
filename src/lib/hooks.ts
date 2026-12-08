import { useEffect, useMemo, useState } from 'react';
import { starterList, starterLists } from './starter';
import { computeStats, currentSeason, type Season, type Stats } from './stats';
import { useApp, useView, type View } from './store';
import type { BeerList } from './types';

/** Stats for a season over everything on this phone (synced + still uploading). */
export function useStats(season?: Season): { view: View; stats: Stats | null; season: Season } {
  const view = useView();
  const s = view.settings;
  const resolved: Season = season ?? (s ? currentSeason(s) : 'practice');
  const day = useDayTick();
  const stats = useMemo(
    () =>
      s
        ? computeStats({
            settings: s,
            profiles: view.profiles,
            beers: view.beers,
            venues: view.venues,
            logs: view.logs,
            season: resolved,
          })
        : null,
    // `day` re-runs the numbers as time passes (pace, streaks, day boundaries)
    [view, resolved, day, s],
  );
  return { view, stats, season: resolved };
}

/** Re-renders every `ms` (for "5 min ago" labels). */
export function useNow(ms = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** Changes value roughly every 10 minutes, so long-lived screens refresh pace and streaks. */
function useDayTick(): number {
  const now = useNow(10 * 60_000);
  return Math.floor(now / (10 * 60_000));
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Remembers a small value on this phone (last measure used, filters…). */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`beer1000-${key}`);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(`beer1000-${key}`, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  };
  return [value, set];
}

/** The group's own lists (newest change first), and the starter lists that come with the app. */
export function useAllLists(): { own: BeerList[]; starter: BeerList[]; all: BeerList[] } {
  const lists = useApp((s) => s.data.lists);
  return useMemo(() => {
    const own = Object.values(lists).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const starter = starterLists();
    return { own, starter, all: [...own, ...starter] };
  }, [lists]);
}

/** A list by id: one of the group's, or a starter list. */
export function useList(id: string): BeerList | undefined {
  const own = useApp((s) => s.data.lists[id]);
  return own ?? starterList(id);
}
