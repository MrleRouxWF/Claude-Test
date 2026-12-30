import { MEASURES } from './styles';

const nf0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

export const int = (n: number) => nf0.format(n);
export const dec1 = (n: number) => nf1.format(n);
export const money = (pence: number) => gbp.format(pence / 100);

/** Pints’ worth: one decimal place below 100 (a third is 0.3, “2” not “2.0”), whole pints from 100. */
export function pints(n: number): string {
  return Math.abs(n) < 99.95 ? dec1(n).replace(/\.0$/, '') : nf0.format(n);
}

/** “1 pint”, “0.5 pints”, “30.8 pints”. */
export function pintsText(n: number): string {
  const t = pints(n);
  return `${t} ${t === '1' ? 'pint' : 'pints'}`;
}

export function compact(n: number): string {
  if (Math.abs(n) < 10_000) return nf0.format(n);
  if (Math.abs(n) < 1_000_000) return `${dec1(n / 1000).replace(/\.0$/, '')}K`;
  return `${dec1(n / 1_000_000).replace(/\.0$/, '')}M`;
}

export function measureName(ml: number, serve?: string | null): string {
  const exact = MEASURES.find((m) => m.ml === ml && (!m.serve || !serve || m.serve === serve));
  if (exact) return exact.label;
  return `${ml} ml`;
}

export function abvText(abv: number | null | undefined): string {
  return abv == null ? '' : `${dec1(abv)}%`;
}

export function beerLine(brewery: string, style: string | null, abv: number | null): string {
  return [brewery, style, abvText(abv)].filter(Boolean).join(' · ');
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.round((now - Date.parse(iso)) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} d ago`;
  return shortDate(iso);
}

export function shortDate(iso: string, tz?: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: tz });
}

export function longDate(iso: string, tz?: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: tz,
  });
}

export function clockTime(iso: string, tz?: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
}

export function dayKeyLabel(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${int(n)} ${n === 1 ? one : many}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
