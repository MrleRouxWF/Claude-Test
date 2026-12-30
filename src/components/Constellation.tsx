// Option 2: the group's places as a constellation. No street map: each place
// is a star at its true position relative to the others (north up, to scale),
// sized by pints’ worth. Lines join the places drunk at on the same night;
// Heat bins the pints into hexagons; Replay plays the season back day by day.
// It draws everything itself, so it needs no map server and works with no signal.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { int, pints, pintsText } from '../lib/format';
import type { MapArea, MapData, MapNight, MapPlace } from '../lib/map';
import type { Profile } from '../lib/types';
import { placeColour, regularsLegend } from '../screens/MapScreen';
import { Legend, SeqLegend, seqColor, TipBox, TipRows, useTip, useWidth } from './charts';
import { Icon } from './Icon';

type Mode = 'stars' | 'heat' | 'nights';

const R_MIN = 3;
const R_MAX = 17;
const KM_PER_DEG = 111.32;
const PAD = 30;
const LABELS = 5;
const NICE_M = [50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000];

/** A dot on the chart: a place, or (zoomed out to every area) a whole area. */
interface Star {
  id: string;
  name: string;
  lat: number;
  lng: number;
  pints: number; // so far, during a replay
  final: number;
  top: string | null;
  place?: MapPlace;
  area?: MapArea;
}

interface Edge {
  a: string;
  b: string;
  nights: number;
}

export default function Constellation({ data, profiles, who }: { data: MapData; profiles: Profile[]; who: string | null }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(ref);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [mode, setMode] = useState<Mode>('stars');
  const [area, setArea] = useState<string>(() => data.areas[0]?.key ?? 'all');
  const [picked, setPicked] = useState<Star | null>(null);
  const replay = useReplay(data);
  const all = area === 'all';
  const shown = all ? null : (data.areas.find((a) => a.key === area) ?? data.areas[0]);
  const view: Mode = all ? 'stars' : mode;

  // a new view starts afresh
  useEffect(() => {
    setPicked(null);
    hide();
  }, [area, mode, who, data]); // hide is new each render: not a dependency

  const pintsAt = replay.pintsAt;
  const stars: Star[] = useMemo(() => {
    if (!shown) {
      return data.areas.map((a) => ({
        id: a.key,
        name: a.name,
        lat: a.lat,
        lng: a.lng,
        pints: a.places.reduce((n, p) => n + (pintsAt ? (pintsAt.get(p.venue.id) ?? 0) : p.pints), 0),
        final: a.pints,
        top: areaTop(a),
        area: a,
      }));
    }
    return shown.places.map((p) => ({
      id: p.venue.id,
      name: p.venue.name,
      lat: p.lat,
      lng: p.lng,
      pints: pintsAt ? (pintsAt.get(p.venue.id) ?? 0) : p.pints,
      final: p.pints,
      top: p.top,
      place: p,
    }));
  }, [data, shown, pintsAt]);

  const height = Math.round(Math.min(480, Math.max(280, width * 1.1)));
  const proj = useMemo(() => projector(stars, width, height, all ? 20 : 0.6), [stars, width, height, all]);
  const maxFinal = Math.max(...stars.map((s) => s.final));
  const radius = (s: Star) => (s.pints > 0 ? R_MIN + (R_MAX - R_MIN) * Math.sqrt(s.pints / maxFinal) : 0);
  const byId = useMemo(() => new Map(stars.map((s) => [s.id, s])), [stars]);
  // a night's stops in this area (a day trip's evening still counts here, without the lunch back home)
  const nights = useMemo(
    () =>
      shown
        ? data.nights.flatMap((n) => {
            if (replay.upTo && n.day > replay.upTo) return [];
            const stops = n.stops.filter((id) => byId.has(id)).filter((id, i, here) => i === 0 || here[i - 1] !== id);
            return stops.length > 1 ? [{ ...n, stops }] : [];
          })
        : [],
    [data.nights, shown, replay.upTo, byId],
  );
  const edges = useMemo(() => edgesOf(nights), [nights]);
  const maxEdge = Math.max(1, ...edges.map((e) => e.nights));
  const colour = (s: Star) => placeColour({ top: s.top } as MapPlace, who, profiles);
  const walkColour = who ? placeColour({ top: null } as MapPlace, who, profiles) : 'var(--group)';
  const nameOf = (id: string) => profiles.find((p) => p.id === id)?.display_name ?? 'Someone';

  const starTip = (s: Star): ReactNode => (
    <TipRows
      title={s.name}
      rows={[
        { label: s.pints === 1 ? 'pint' : 'pints', value: pints(s.pints) },
        ...(s.area
          ? [{ label: s.area.places.length === 1 ? 'place' : 'places', value: int(s.area.places.length) }]
          : [
              { label: s.place!.newBeers === 1 ? 'beer new to the group' : 'beers new to the group', value: int(s.place!.newBeers) },
              { label: s.place!.visits === 1 ? 'visit' : 'visits', value: int(s.place!.visits) },
            ]),
        ...(who ? [] : [s.top ? { label: 'has had the most', value: nameOf(s.top) } : { label: 'for the most', value: 'Tied' }]),
      ]}
    />
  );
  const openStar = (s: Star) => {
    const p = proj.at(s.lat, s.lng);
    show(p.x, p.y - Math.max(radius(s), 6), starTip(s));
    setPicked(s);
  };

  // the biggest first, so a small star is never hidden under a big one
  const order = [...stars].sort((a, b) => b.final - a.final);
  const drawn = order.filter((s) => s.pints > 0);
  const labels = placeLabels(
    drawn.slice(0, all ? 8 : LABELS),
    drawn,
    (s) => ({ ...proj.at(s.lat, s.lng), r: view === 'nights' ? 4.5 : radius(s) }),
    width,
    height,
    all ? (s) => `${s.name} · ${pintsText(s.pints)}` : (s) => s.name,
  );
  const hexes = view === 'heat' ? hexBins(stars, proj.at, Math.max(14, Math.min(26, width / 14))) : [];
  const maxHex = Math.max(0, ...hexes.map((h) => h.pints));
  const scale = scaleBar(proj.pxPerKm, width);
  const legend = regularsLegend(data, profiles, who);
  const longest = longestNight(nights);
  const walked = edges[0];

  return (
    <div className="stack" style={{ gap: 10 }}>
      {!all && (
        <div className="segmented" role="group" aria-label="Show the pints as">
          <button aria-pressed={mode === 'stars'} onClick={() => setMode('stars')}>
            Stars
          </button>
          <button aria-pressed={mode === 'heat'} onClick={() => setMode('heat')}>
            Heat
          </button>
          <button aria-pressed={mode === 'nights'} onClick={() => setMode('nights')}>
            Nights out
          </button>
        </div>
      )}
      {data.areas.length > 1 && (
        <div className="chips" role="group" aria-label="Area">
          {data.areas.map((a) => (
            <button key={a.key} className="chip" aria-pressed={area === a.key} onClick={() => setArea(a.key)}>
              {a.name}
            </button>
          ))}
          <button className="chip" aria-pressed={all} onClick={() => setArea('all')}>
            All of them
          </button>
        </div>
      )}
      {view === 'stars' && (
        <>
          <div className="small muted">
            {all ? 'Each star is a whole area, at its true distance from the others.' : 'Each star is a place, at its true distance from the others.'} Bigger
            star, more pints{all || !edges.length ? '' : '; lines join places drunk at on the same night'}.
            {legend.length ? ' The colour is whoever’s had the most there.' : ''}
          </div>
          {legend.length > 0 && <Legend items={legend} />}
        </>
      )}
      {view === 'heat' && (
        <>
          <div className="small muted">The pints, added up in patches about {scale.patch} across.</div>
          <SeqLegend max={maxHex} unit="pints" format={pints} />
        </>
      )}
      {view === 'nights' && (
        <div className="small muted">
          {edges.length
            ? 'A line joins two places drunk at one after the other on the same night; the thicker, the more nights.'
            : 'No nights out at two or more places here yet.'}
        </div>
      )}
      <div className="chart constellation" ref={ref} onPointerLeave={hide}>
        {width > 0 && (
          <svg height={height} role="img" aria-label={`${all ? 'Every area' : `The places in ${shown!.name}`}, to scale. The table has the same numbers.`}>
            <defs>
              <pattern id={`${uid}-sky`} width="18" height="18" patternUnits="userSpaceOnUse">
                <circle cx="9" cy="9" r="1" className="sky-dot" />
              </pattern>
            </defs>
            <rect className="sky" width={width} height={height} rx={12} />
            <rect width={width} height={height} rx={12} fill={`url(#${uid}-sky)`} />
            {/* heat: hexagons of pints, a 2px gap between them */}
            {hexes.map((h) => (
              <polygon
                key={h.key}
                className="mark hex"
                points={hexPoints(h.x, h.y, h.size)}
                fill={seqColor(h.pints, maxHex)}
                onPointerEnter={() => show(h.x, h.y - h.size, hexTip(h))}
                onPointerDown={() => show(h.x, h.y - h.size, hexTip(h))}
              />
            ))}
            {/* nights out: under the stars, faint in Stars, the picture itself in Nights out */}
            {view !== 'heat' &&
              edges.map((e) => {
                const [a, b] = [proj.at(byId.get(e.a)!.lat, byId.get(e.a)!.lng), proj.at(byId.get(e.b)!.lat, byId.get(e.b)!.lng)];
                const w = view === 'nights' ? 1.5 + 4.5 * Math.sqrt(e.nights / maxEdge) : 1 + 1.5 * Math.sqrt(e.nights / maxEdge);
                const open = () =>
                  show(
                    (a.x + b.x) / 2,
                    Math.min(a.y, b.y),
                    <TipRows title={`${byId.get(e.a)!.name} – ${byId.get(e.b)!.name}`} rows={[{ label: e.nights === 1 ? 'night out' : 'nights out', value: int(e.nights) }]} />,
                  );
                return (
                  <g key={`${e.a}|${e.b}`}>
                    <line
                      className={view === 'nights' ? 'walk' : 'walk faint'}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      strokeWidth={w}
                      style={view === 'nights' ? { stroke: walkColour } : undefined}
                    />
                    {view === 'nights' && <line className="hit-line" x1={a.x} y1={a.y} x2={b.x} y2={b.y} onPointerEnter={open} onPointerDown={open} />}
                  </g>
                );
              })}
            {view !== 'heat' &&
              order.map((s) => {
                const r = view === 'nights' ? (s.pints > 0 ? 4.5 : 0) : radius(s);
                if (!r) return null;
                const p = proj.at(s.lat, s.lng);
                return (
                  <g key={s.id}>
                    <circle
                      className={`mark star${picked?.id === s.id ? ' picked' : ''}`}
                      cx={p.x}
                      cy={p.y}
                      r={r}
                      fill={view === 'nights' ? 'var(--surface)' : colour(s)}
                      style={view === 'nights' ? { stroke: 'var(--ink-2)', strokeWidth: 1.5 } : undefined}
                    />
                    <circle
                      className="hit"
                      data-star={s.name}
                      cx={p.x}
                      cy={p.y}
                      r={Math.max(r, 12)}
                      onPointerEnter={() => openStar(s)}
                      onPointerDown={() => openStar(s)}
                    />
                  </g>
                );
              })}
            {view === 'heat' &&
              order.map((s) => {
                if (!(s.pints > 0)) return null;
                const p = proj.at(s.lat, s.lng);
                return <circle key={s.id} className="heat-place" cx={p.x} cy={p.y} r={1.6} />;
              })}
            {view !== 'heat' &&
              labels.map((l) => (
                <text key={l.id} className="star-label" x={l.x} y={l.y} textAnchor={l.anchor}>
                  {l.text}
                </text>
              ))}
            {/* to scale, north up */}
            <g className="scale-bar" transform={`translate(12 ${height - 14})`}>
              <path d={`M0 -5V0H${scale.px}V-5`} />
              <text x={scale.px / 2} y={-8} textAnchor="middle">
                {scale.label}
              </text>
            </g>
            <g className="north" transform={`translate(${width - 18} 14)`}>
              <path d="M0 0l5 10H-5z" />
              <text y={24} textAnchor="middle">
                N
              </text>
            </g>
            {replay.upTo && (
              <g className="replay-date">
                <text x={12} y={22} className="label-strong">
                  {dayName(replay.upTo)}
                </text>
                <text x={12} y={38}>
                  {pintsText(stars.reduce((n, s) => n + s.pints, 0))} so far
                </text>
              </g>
            )}
          </svg>
        )}
        <TipBox tip={tip} width={width} />
      </div>
      <div className="spread" style={{ flexWrap: 'wrap' }}>
        {replay.days > 1 ? (
          <button className="btn small" onClick={replay.playing ? replay.stop : replay.play}>
            <Icon name={replay.playing ? 'stop' : 'play'} size={16} />
            {replay.playing ? 'Stop' : 'Replay the season'}
          </button>
        ) : (
          <span />
        )}
        {picked?.place && (
          <a className="small" href={`#/place/${picked.place.venue.id}`}>
            Open {picked.name} ›
          </a>
        )}
        {picked?.area && (
          <button className="btn small ghost" onClick={() => setArea(picked.area!.key)}>
            Zoom in to {picked.name}
          </button>
        )}
      </div>
      {view === 'nights' && longest && (
        <p className="small muted" style={{ margin: 0 }}>
          {int(nights.length)} {nights.length === 1 ? 'night' : 'nights'} out at two or more places. The longest: {int(longest.places)} places on{' '}
          {dayName(longest.night.day)}
          {who ? '' : ` (${nameOf(longest.night.user)})`}.
          {walked ? ` Most walked: ${byId.get(walked.a)!.name} – ${byId.get(walked.b)!.name}, ${plural(walked.nights, 'night')}.` : ''}
        </p>
      )}
    </div>
  );
}

const plural = (n: number, one: string) => `${int(n)} ${n === 1 ? one : `${one}s`}`;

function hexTip(h: Hex): ReactNode {
  const names = [...h.stars].sort((a, b) => b.pints - a.pints).map((s) => s.name);
  return (
    <TipRows
      title={names.length === 1 ? names[0] : `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`}
      rows={[{ label: h.pints === 1 ? 'pint' : 'pints', value: pints(h.pints) }]}
    />
  );
}

/** Plays the season back: every few frames, the next beer day's pints land on the map. */
function useReplay(data: MapData) {
  const days = useMemo(() => [...new Set(data.steps.map((s) => s.day))], [data.steps]);
  const [frame, setFrame] = useState<number | null>(null);
  const raf = useRef(0);
  const stop = () => {
    cancelAnimationFrame(raf.current);
    setFrame(null);
  };
  useEffect(() => stop, []);
  useEffect(() => stop(), [data]);
  const play = () => {
    cancelAnimationFrame(raf.current);
    const ms = Math.min(9000, Math.max(3000, days.length * 140));
    const start = performance.now();
    const tick = (now: number) => {
      const t = (now - start) / ms;
      if (t >= 1) {
        // the last day stays up a moment, then the full picture is back
        setFrame(days.length - 1);
        raf.current = requestAnimationFrame(function hold(later) {
          if (later - start < ms + 900) raf.current = requestAnimationFrame(hold);
          else setFrame(null);
        });
        return;
      }
      setFrame(Math.min(days.length - 1, Math.floor(t * days.length)));
      raf.current = requestAnimationFrame(tick);
    };
    setFrame(0);
    raf.current = requestAnimationFrame(tick);
  };
  const upTo = frame == null ? null : days[frame];
  const pintsAt = useMemo(() => {
    if (!upTo) return null;
    const m = new Map<string, number>();
    for (const s of data.steps) {
      if (s.day > upTo) break;
      m.set(s.venue, (m.get(s.venue) ?? 0) + s.pints);
    }
    return m;
  }, [data.steps, upTo]);
  return { days: days.length, playing: frame != null, upTo, pintsAt, play, stop };
}

/** North up and to scale: a local flat projection, fitted to the box. */
function projector(stars: Star[], w: number, h: number, minKm: number) {
  const lat0 = stars.reduce((n, s) => n + s.lat, 0) / Math.max(1, stars.length);
  const kx = KM_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const xs = stars.map((s) => s.lng * kx);
  const ys = stars.map((s) => s.lat * KM_PER_DEG);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pxPerKm = Math.min((w - 2 * PAD) / Math.max(x1 - x0, minKm), (h - 2 * PAD - 24) / Math.max(y1 - y0, minKm));
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  return {
    pxPerKm,
    at: (lat: number, lng: number) => ({ x: w / 2 + (lng * kx - cx) * pxPerKm, y: h / 2 - (lat * KM_PER_DEG - cy) * pxPerKm }),
  };
}

function scaleBar(pxPerKm: number, width: number) {
  const target = ((width * 0.28) / pxPerKm) * 1000;
  const m = [...NICE_M].reverse().find((x) => x <= target) ?? NICE_M[0];
  const label = (metres: number) => (metres >= 1000 ? `${int(metres / 1000)} km` : `${int(metres)} m`);
  // a heat patch is a hexagon about 2 × its size across
  const patchM = ((2 * Math.max(14, Math.min(26, width / 14))) / pxPerKm) * 1000;
  const patch = patchM >= 1000 ? `${Math.round(patchM / 100) / 10} km` : `${Math.round(patchM / 10) * 10} m`;
  return { px: (m / 1000) * pxPerKm, label: label(m), patch };
}

/** Undirected steps between places, counted once per night. */
function edgesOf(nights: MapNight[]): Edge[] {
  const all = new Map<string, Edge>();
  for (const n of nights) {
    const seen = new Set<string>();
    for (let i = 1; i < n.stops.length; i++) {
      const [a, b] = [n.stops[i - 1], n.stops[i]].sort();
      const key = `${a}|${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const e = all.get(key);
      if (e) e.nights += 1;
      else all.set(key, { a, b, nights: 1 });
    }
  }
  return [...all.values()].sort((x, y) => y.nights - x.nights || x.a.localeCompare(y.a));
}

function longestNight(nights: MapNight[]): { night: MapNight; places: number } | null {
  let best: { night: MapNight; places: number } | null = null;
  for (const n of nights) {
    const places = new Set(n.stops).size;
    if (!best || places > best.places || (places === best.places && n.stops.length > best.night.stops.length)) best = { night: n, places };
  }
  return best;
}

/** Who has had the most pints across an area's places; null when two tie. */
function areaTop(a: MapArea): string | null {
  const by: Record<string, number> = {};
  for (const p of a.places) for (const [id, n] of Object.entries(p.byPerson)) by[id] = (by[id] ?? 0) + n;
  const ranked = Object.entries(by).sort((x, y) => y[1] - x[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1] + 1e-9) ? ranked[0][0] : null;
}

interface Hex {
  key: string;
  x: number;
  y: number;
  size: number;
  pints: number;
  stars: Star[];
}

/** Pointy-top hexagons in screen space; each star's pints go to the one it falls in. */
function hexBins(stars: Star[], at: (lat: number, lng: number) => { x: number; y: number }, size: number): Hex[] {
  const bins = new Map<string, Hex>();
  for (const s of stars) {
    if (!(s.pints > 0)) continue;
    const { x, y } = at(s.lat, s.lng);
    const [q, r] = hexRound(((Math.sqrt(3) / 3) * x - y / 3) / size, ((2 / 3) * y) / size);
    const key = `${q},${r}`;
    const bin = bins.get(key);
    if (bin) {
      bin.pints += s.pints;
      bin.stars.push(s);
    } else bins.set(key, { key, x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r, size, pints: s.pints, stars: [s] });
  }
  return [...bins.values()];
}

function hexRound(qf: number, rf: number): [number, number] {
  const sf = -qf - rf;
  let [q, r] = [Math.round(qf), Math.round(rf)];
  const s = Math.round(sf);
  const [dq, dr, ds] = [Math.abs(q - qf), Math.abs(r - rf), Math.abs(s - sf)];
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q, r];
}

function hexPoints(x: number, y: number, size: number): string {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 30);
    return `${(x + size * Math.cos(a)).toFixed(1)},${(y + size * Math.sin(a)).toFixed(1)}`;
  }).join(' ');
}

/** Direct labels for the biggest stars, beside them, skipping any that would overlap a label or another star. */
function placeLabels(
  stars: Star[],
  others: Star[],
  at: (s: Star) => { x: number; y: number; r: number },
  w: number,
  h: number,
  text: (s: Star) => string,
): Array<{ id: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string }> {
  const CHAR = 6.2;
  const boxes: Array<[number, number, number, number]> = [];
  const out: Array<{ id: string; x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string }> = [];
  const overlaps = (b: [number, number, number, number], o: [number, number, number, number]) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1];
  const dots = others.map((o) => {
    const { x, y, r } = at(o);
    return { id: o.id, box: [x - r, y - r, x + r, y + r] as [number, number, number, number] };
  });
  const hits = (b: [number, number, number, number], own: string) => boxes.some((o) => overlaps(b, o)) || dots.some((d) => d.id !== own && overlaps(b, d.box));
  for (const s of stars) {
    const { x, y, r } = at(s);
    const t = text(s);
    const tw = t.length * CHAR;
    // to the right, the left, above, then below
    const spots = [
      { anchor: 'start' as const, x: x + r + 4, y: y + 4, box: [x + r + 4, y - 8, x + r + 4 + tw, y + 5] },
      { anchor: 'end' as const, x: x - r - 4, y: y + 4, box: [x - r - 4 - tw, y - 8, x - r - 4, y + 5] },
      { anchor: 'middle' as const, x, y: y - r - 5, box: [x - tw / 2, y - r - 17, x + tw / 2, y - r - 4] },
      { anchor: 'middle' as const, x, y: y + r + 13, box: [x - tw / 2, y + r + 2, x + tw / 2, y + r + 15] },
    ];
    for (const spot of spots) {
      const box = spot.box as [number, number, number, number];
      if (box[0] < 2 || box[2] > w - 2 || box[1] < 2 || box[3] > h - 30 || hits(box, s.id)) continue;
      boxes.push(box);
      out.push({ id: s.id, x: spot.x, y: spot.y, anchor: spot.anchor, text: t });
      break;
    }
  }
  return out;
}

function dayName(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
