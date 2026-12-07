import type { View } from './store';

export const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Text starting = + - @ would run as a formula in Excel / Sheets. Numbers
  // are left alone: a longitude west of Greenwich is negative.
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** Every log as a spreadsheet, so the data is never trapped in the app. */
export function logsCsv(view: View): string {
  const head = [
    'drunk_at', 'person', 'beer', 'brewery', 'style', 'abv', 'rating', 'volume_ml', 'serve',
    'price_gbp', 'place', 'place_kind', 'note', 'lat', 'lng', 'log_id', 'beer_id',
  ];
  const rows = [...view.logs].reverse().map((l) => {
    const b = view.beers[l.beer_id];
    const v = l.venue_id ? view.venues[l.venue_id] : undefined;
    return [
      l.drunk_at, view.profile[l.user_id]?.display_name, b?.name, b?.brewery, b?.style, b?.abv, l.rating,
      l.volume_ml, l.serve, l.price_pence == null ? '' : (l.price_pence / 100).toFixed(2), v?.name, v?.kind,
      l.note, l.lat, l.lng, l.id, l.beer_id,
    ].map(csvCell).join(',');
  });
  return [head.join(','), ...rows].join('\n');
}

export function download(filename: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
