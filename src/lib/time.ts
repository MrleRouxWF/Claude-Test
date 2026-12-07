// Time-zone aware date helpers. All "which day / which hour" questions are
// answered in the challenge's time zone (Europe/London by default), so a
// phone abroad or a wrong phone zone doesn't move anyone's stats.
//
// A "beer day" runs 04:00–04:00: a pint at 00:30 on Saturday morning still
// belongs to Friday night.

export const DAY_START_HOUR = 4;
const DAY_MS = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, f);
  }
  return f;
}

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

export function localParts(date: Date, tz: string): LocalParts {
  const out: Record<string, number> = {};
  for (const p of fmt(tz).formatToParts(date)) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour === 24 ? 0 : out.hour, minute: out.minute };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' of the calendar date in tz. */
export function calendarDayKey(date: Date, tz: string): string {
  const p = localParts(date, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * 'YYYY-MM-DD' of the beer day (04:00–04:00 local time) in tz. Worked out
 * from the local clock, not by subtracting four hours, so the nights the
 * clocks change still split at 04:00.
 */
export function beerDayKey(date: Date, tz: string): string {
  const p = localParts(date, tz);
  const key = `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  return p.hour < DAY_START_HOUR ? addDays(key, -1) : key;
}

export function dayKeyToUtc(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((dayKeyToUtc(toKey) - dayKeyToUtc(fromKey)) / DAY_MS);
}

export function addDays(key: string, n: number): string {
  const d = new Date(dayKeyToUtc(key) + n * DAY_MS);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 0 = Monday … 6 = Sunday, for a day key. */
export function dayOfWeek(key: string): number {
  return (new Date(dayKeyToUtc(key)).getUTCDay() + 6) % 7;
}

/** Monday of the week containing key. */
export function weekStart(key: string): string {
  return addDays(key, -dayOfWeek(key));
}

export const DOW_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DOW_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Value for an <input type="datetime-local"> showing `iso` in the phone's own zone. */
export function toLocalInputValue(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInputValue(v: string): string {
  return new Date(v).toISOString();
}
