// Parsing what people type into the log form.

/**
 * A price in pence, from what someone types at the bar: "£5.40", "5.40",
 * "5,40" and "540" all mean £5.40; "5" means £5 (whole numbers under 50 are
 * pounds), "80p" means 80p. null = left blank, NaN = not a price.
 */
export function parsePrice(s: string): number | null {
  const t = s.replace(/[£\s]/g, '').replace(',', '.');
  if (!t) return null;
  if (/p$/i.test(t)) {
    const n = Number(t.slice(0, -1));
    return t.length > 1 && Number.isInteger(n) && n >= 0 && n <= 100000 ? n : NaN;
  }
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return NaN;
  const pence = t.includes('.') || n < 50 ? Math.round(n * 100) : Math.round(n);
  return pence <= 100000 ? pence : NaN;
}

/** ABV as a percentage to one decimal place. null = left blank, NaN = not an ABV. */
export function parseAbv(s: string): number | null {
  const t = s.replace('%', '').replace(',', '.').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 70 ? Math.round(n * 10) / 10 : NaN;
}
