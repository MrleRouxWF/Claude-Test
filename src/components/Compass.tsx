// Option 3: the beer compass. Your local (the place with the most pints) is in
// the middle; every other place sits in its true direction from it, as far out
// as it is away on a stretched scale (each ring is further than the last), so
// the pub round the corner and the weekend in Brussels fit on one picture. Drawn
// in SVG by the app: no map server, works with no signal.
import { useEffect, useState, type ReactNode } from 'react';
import { int, pints } from '../lib/format';
import { bearingDeg, compassPoint, distanceKm, type MapData, type MapPlace } from '../lib/map';
import type { Profile } from '../lib/types';
import { placeColour, regularsLegend } from '../screens/MapScreen';
import { Legend, TipBox, TipRows, useTip, useWidth } from './charts';

const D0 = 0.1; // km: below this the scale is roughly even, above it it stretches
const RINGS_KM = [0.25, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10_000, 20_000];
const R_MIN = 3;
const R_MAX = 15;
const EDGE = 34; // room round the outer ring for N, E, S, W and labels

interface Dot {
  p: MapPlace;
  km: number;
  deg: number;
  x: number;
  y: number;
  r: number;
}

export default function Compass({ data, profiles, who }: { data: MapData; profiles: Profile[]; who: string | null }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(ref);
  const [picked, setPicked] = useState<MapPlace | null>(null);
  useEffect(() => {
    setPicked(null);
    hide();
  }, [data, who]); // hide is new each render: not a dependency

  const local = data.places[0]; // most pints
  const far = Math.max(...data.places.map((p) => distanceKm(local.lat, local.lng, p.lat, p.lng)));
  const outerKm = RINGS_KM.find((km) => km >= far && km >= 1) ?? RINGS_KM[RINGS_KM.length - 1];
  const size = width;
  const [cx, cy] = [size / 2, size / 2];
  const R = Math.max(40, size / 2 - EDGE);
  const stretch = (km: number) => (R * Math.log10(1 + km / D0)) / Math.log10(1 + outerKm / D0);
  const rings = pickRings(outerKm, stretch, R);
  const max = local.pints;
  const dots: Dot[] = data.places.map((p) => {
    const km = distanceKm(local.lat, local.lng, p.lat, p.lng);
    const deg = p === local ? 0 : bearingDeg(local.lat, local.lng, p.lat, p.lng);
    const out = stretch(km);
    const a = (deg * Math.PI) / 180;
    return { p, km, deg, x: cx + out * Math.sin(a), y: cy - out * Math.cos(a), r: R_MIN + (R_MAX - R_MIN) * Math.sqrt(p.pints / max) };
  });
  const nameOf = (id: string) => profiles.find((x) => x.id === id)?.display_name ?? 'Someone';
  const legend = regularsLegend(data, profiles, who);
  const whose = who ? `${nameOf(who)}’s local` : 'your local';
  const Whose = who ? whose : 'Your local';

  const dotTip = (d: Dot): ReactNode => (
    <TipRows
      title={d.p.venue.name}
      rows={[
        d.p === local ? { label: 'in the middle', value: Whose } : { label: `from ${local.venue.name}`, value: `${distanceText(d.km)} ${compassPoint(d.deg)}` },
        { label: d.p.pints === 1 ? 'pint' : 'pints', value: pints(d.p.pints) },
        { label: d.p.newBeers === 1 ? 'beer new to the group' : 'beers new to the group', value: int(d.p.newBeers) },
        { label: d.p.visits === 1 ? 'visit' : 'visits', value: int(d.p.visits) },
        ...(who ? [] : [d.p.top ? { label: 'has had the most', value: nameOf(d.p.top) } : { label: 'for the most', value: 'Tied' }]),
      ]}
    />
  );
  const open = (d: Dot) => {
    show(d.x, d.y - Math.max(d.r, 6), dotTip(d));
    setPicked(d.p);
  };

  // labels: the local; every area away from it at its biggest place, with how far; then the next biggest nearby
  const home = data.areas.find((a) => a.places.includes(local));
  const away = data.areas.filter((a) => a !== home).map((a) => a.places[0]);
  const byPlace = new Map(dots.map((d) => [d.p, d]));
  const wanted: Array<{ d: Dot; text: string }> = [
    ...away.map((p) => {
      const d = byPlace.get(p)!;
      const town = data.areas.find((a) => a.places.includes(p))!.name;
      return { d, text: `${town} · ${distanceText(d.km)} ${compassPoint(d.deg)}` };
    }),
    ...dots.filter((d) => d.p !== local && home?.places.includes(d.p)).slice(0, 3).map((d) => ({ d, text: d.p.venue.name })),
  ];
  const localDot = byPlace.get(local)!;
  const localY = cy + localDot.r + 14;
  const localW = local.venue.name.length * 6.6;
  const { labels, boxes } = placeLabels(wanted, dots, size, size, [[cx - localW / 2, localY - 11, cx + localW / 2, localY + 3]]);
  // each ring's distance sits on the ring, wherever round it is clear of the dots and the names
  const ringLabels = rings.flatMap((km) => {
    const text = distanceText(km);
    const tw = text.length * 5.8;
    for (const deg of [0, 180, 90, 270, 45, 315, 135, 225]) {
      const a = (deg * Math.PI) / 180;
      const [x, y] = [cx + stretch(km) * Math.sin(a), cy - stretch(km) * Math.cos(a)];
      const box: [number, number, number, number] = [x - tw / 2 - 2, y - 7, x + tw / 2 + 2, y + 6];
      if (boxes.some((o) => overlaps(box, o)) || dots.some((d) => overlaps(box, [d.x - d.r, d.y - d.r, d.x + d.r, d.y + d.r]))) continue;
      boxes.push(box);
      return [{ km, x, y: y + 3.5, text }];
    }
    return [];
  });
  const order = [...dots].sort((a, b) => b.p.pints - a.p.pints);
  const within = (km: number) => dots.filter((d) => d.km <= km).reduce((n, d) => n + d.p.pints, 0) / Math.max(1e-9, data.mapped);
  const furthest = dots.reduce((a, b) => (b.km > a.km ? b : a), dots[0]);
  const pct = (x: number) => `${Math.round(x * 100)}%`;

  return (
    <div className="stack" style={{ gap: 10, marginTop: 8 }}>
      <div className="small muted">
        {local.venue.name}, {whose}, is in the middle. Every other place is in its true direction; the rings stretch, so each is further out than
        the last. Bigger dot, more pints.
        {legend.length ? ' The colour is whoever’s had the most there.' : ''}
      </div>
      {legend.length > 0 && <Legend items={legend} />}
      <div className="chart compass" ref={ref} onPointerLeave={hide}>
        {size > 0 && (
          <svg height={size} role="img" aria-label={`A compass round ${local.venue.name}: each place’s direction and distance. The table has the same numbers.`}>
            <circle className="face" cx={cx} cy={cy} r={R + 14} />
            {[0, 45, 90, 135].map((deg) => {
              const a = (deg * Math.PI) / 180;
              const [dx, dy] = [Math.sin(a) * (R + 6), -Math.cos(a) * (R + 6)];
              return <line key={deg} className="spoke" x1={cx - dx} y1={cy - dy} x2={cx + dx} y2={cy + dy} />;
            })}
            {rings.map((km) => (
              <circle key={km} className="ring" cx={cx} cy={cy} r={stretch(km)} />
            ))}
            {(['N', 'E', 'S', 'W'] as const).map((t, i) => {
              const a = (i * 90 * Math.PI) / 180;
              return (
                <text key={t} className="point" x={cx + Math.sin(a) * (R + 24)} y={cy - Math.cos(a) * (R + 24) + 4} textAnchor="middle">
                  {t}
                </text>
              );
            })}
            {/* the biggest first, so a small dot is never hidden under a big one */}
            {order.map((d) => (
              <g key={d.p.venue.id}>
                <circle className={`mark dot${picked === d.p ? ' picked' : ''}`} cx={d.x} cy={d.y} r={d.r} fill={placeColour(d.p, who, profiles)} />
                <circle
                  className="hit"
                  data-place={d.p.venue.name}
                  cx={d.x}
                  cy={d.y}
                  r={Math.max(d.r, 12)}
                  onPointerEnter={() => open(d)}
                  onPointerDown={() => open(d)}
                />
              </g>
            ))}
            <text className="local-label label-strong" x={cx} y={localY} textAnchor="middle">
              {local.venue.name}
            </text>
            {labels.map((l) => (
              <text key={l.id} className="dot-label" x={l.x} y={l.y} textAnchor={l.anchor}>
                {l.text}
              </text>
            ))}
            {ringLabels.map((l) => (
              <text key={l.km} className="ring-label" x={l.x} y={l.y} textAnchor="middle">
                {l.text}
              </text>
            ))}
          </svg>
        )}
        <TipBox tip={tip} width={size} />
      </div>
      {picked && (
        <a className="small" href={`#/place/${picked.venue.id}`} style={{ alignSelf: 'flex-end' }}>
          Open {picked.venue.name} ›
        </a>
      )}
      {data.places.length > 1 ? (
        <p className="small muted" style={{ margin: 0 }}>
          {pct(within(1))} of the pints were within 1 km of {local.venue.name}
          {within(5) > within(1) ? `, ${pct(within(5))} within 5 km` : ''}. The furthest: {furthest.p.venue.name}, {distanceText(furthest.km)}{' '}
          {compassPoint(furthest.deg)}.
        </p>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Only one place so far. Log beers at more places to see how far the pints roam.
        </p>
      )}
    </div>
  );
}

/** “350 m”, “2.4 km”, “47 km”, “1,050 km”. */
export function distanceText(km: number): string {
  if (km < 1) return `${Math.max(10, Math.round((km * 1000) / 10) * 10)} m`;
  if (km < 10) return `${Math.round(km * 10) / 10} km`;
  return `${int(Math.round(km))} km`;
}

/** Rings at round distances out to the outer one, far enough apart on screen to read. */
function pickRings(outerKm: number, stretch: (km: number) => number, R: number): number[] {
  const out = [outerKm];
  for (const km of [...RINGS_KM].reverse()) {
    if (km >= outerKm) continue;
    const r = stretch(km);
    if (r < 0.14 * R) break;
    if (stretch(out[out.length - 1]) - r >= 0.16 * R) out.push(km);
  }
  return out;
}

/** Labels beside their dots (right, left, above, below), skipping any that would overlap a label or another dot. */
const overlaps = (b: number[], o: number[]) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1];

function placeLabels(wanted: Array<{ d: Dot; text: string }>, dots: Dot[], w: number, h: number, taken: Array<[number, number, number, number]>) {
  const CHAR = 6.2;
  const boxes = [...taken];
  const out: Array<{ id: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string }> = [];
  for (const { d, text } of wanted) {
    const tw = text.length * CHAR;
    const { x, y, r } = d;
    const spots = [
      { anchor: 'start' as const, x: x + r + 4, y: y + 4, box: [x + r + 4, y - 8, x + r + 4 + tw, y + 5] },
      { anchor: 'end' as const, x: x - r - 4, y: y + 4, box: [x - r - 4 - tw, y - 8, x - r - 4, y + 5] },
      { anchor: 'middle' as const, x, y: y - r - 5, box: [x - tw / 2, y - r - 17, x + tw / 2, y - r - 4] },
      { anchor: 'middle' as const, x, y: y + r + 13, box: [x - tw / 2, y + r + 2, x + tw / 2, y + r + 15] },
    ];
    for (const spot of spots) {
      const box = spot.box;
      const blocked =
        box[0] < 2 ||
        box[2] > w - 2 ||
        box[1] < 2 ||
        box[3] > h - 2 ||
        boxes.some((o) => overlaps(box, o)) ||
        dots.some((o) => o !== d && overlaps(box, [o.x - o.r, o.y - o.r, o.x + o.r, o.y + o.r]));
      if (blocked) continue;
      boxes.push(box as [number, number, number, number]);
      out.push({ id: d.p.venue.id, x: spot.x, y: spot.y, anchor: spot.anchor, text });
      break;
    }
  }
  return { labels: out, boxes };
}
