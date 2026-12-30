// The map screen's picture: the group's places as a constellation over
// OpenStreetMap's streets. Each place is a star sized by pints’ worth and
// coloured by whoever has had the most there; Heat adds the pints up in
// hexagons; Nights out joins the places drunk at one after another on the same
// night; Replay plays the season back day by day. Leaflet moves and zooms the
// map, and the stars are drawn over it in SVG, so with no signal (or the
// streets hidden) they stay, on a plain night sky. Loaded only when the map
// screen opens.
//
// OpenStreetMap's tiles are run by volunteers, free for light use like this
// (three phones, no bulk downloading) as long as the map credits them and each
// request says which site it's from. The site sends no referrer anywhere else
// (public/_headers), so the tiles ask for one: the site's address, never a page.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { int, pints, pintsText } from '../lib/format';
import type { MapArea, MapData, MapPlace } from '../lib/map';
import {
  AREA_ZOOM,
  areaInView,
  areaTop,
  dayName,
  hexBins,
  hexPoints,
  longestNight,
  metresPerPixel,
  nightsByArea,
  patchText,
  placeLabels,
  scaleBar,
  walksOf,
  type Box,
  type Hex,
} from '../lib/mapDraw';
import type { Profile } from '../lib/types';
import { placeColour, regularsLegend } from '../screens/MapScreen';
import { Legend, SeqLegend, seqColor, TipBox, TipRows, useTip, useWidth } from './charts';
import { Banner } from './common';
import { Icon } from './Icon';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const R_MIN = 3;
const R_MAX = 17;
const NODE_R = 4.5; // a place in Nights out: the lines are the picture
const EDGE = 40; // px past the frame still drawn, so nothing pops in at the edge
const LABELS = 6;
const FIT: L.FitBoundsOptions = { padding: [36, 36], maxZoom: 16 };

type Mode = 'stars' | 'heat' | 'nights';

/** A dot on the map: a place, or (zoomed out) a whole area. */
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

/** A star where it is on screen now. */
interface Drawn {
  s: Star;
  x: number;
  y: number;
  r: number;
}

const boundsOf = (ps: Array<{ lat: number; lng: number }>) => L.latLngBounds(ps.map((p) => [p.lat, p.lng] as [number, number]));

export default function StarMap({ data, profiles, who }: { data: MapData; profiles: Profile[]; who: string | null }) {
  const [wrap, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(wrap);
  const hideTip = useRef(hide);
  hideTip.current = hide;
  const box = useRef<HTMLDivElement>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const fitted = useRef('');
  const [map, setMap] = useState<L.Map | null>(null);
  const [layer, setLayer] = useState<HTMLElement | null>(null);
  const [placed, setPlaced] = useState(false); // the map has a view
  const [, setFrame] = useState(0);
  const [zooming, setZooming] = useState(false);
  const [mode, setMode] = useState<Mode>('stars');
  const [streets, setStreets] = useState(true);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  const replay = useReplay(data);

  // the map itself, once
  useEffect(() => {
    // on a phone one finger scrolls the page, as everywhere else in the app; two move and zoom the map
    const touch = window.matchMedia('(pointer: coarse)').matches;
    const m = L.map(box.current!, {
      zoomSnap: 0.5,
      minZoom: 3,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
      dragging: !touch,
      scrollWheelZoom: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(m);
    L.control.attribution({ prefix: false }).addTo(m);
    let loaded = 0;
    let failed = 0;
    tiles.current = L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT, referrerPolicy: 'strict-origin-when-cross-origin' })
      .on('loading', () => {
        loaded = 0;
        failed = 0;
      })
      .on('tileload', () => {
        loaded += 1;
        setTilesFailed(false);
      })
      .on('tileerror', () => {
        failed += 1;
      })
      .on('load', () => setTilesFailed(loaded === 0 && failed > 0));
    // the stars are drawn here, over the streets and under the zoom buttons
    const stars = L.DomUtil.create('div', 'star-layer', m.getContainer());
    let raf = 0;
    const redraw = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setFrame((n) => n + 1);
      });
    };
    m.on('move zoom viewreset resize', redraw);
    // while Leaflet animates a zoom the stars would be in the wrong places: hidden until it lands
    m.on('zoomanim', () => setZooming(true));
    m.on('zoomend', () => {
      setZooming(false);
      redraw();
    });
    m.on('movestart zoomstart', () => hideTip.current());
    m.on('click', (e: L.LeafletMouseEvent) => {
      if ((e.originalEvent.target as Element | null)?.closest?.('.hit, .hit-line, .hex')) return;
      setPicked(null);
      hideTip.current();
    });
    let hintTimer = 0;
    const swiped = (e: TouchEvent) => {
      window.clearTimeout(hintTimer);
      setHint(e.touches.length === 1);
      if (e.touches.length === 1) hintTimer = window.setTimeout(() => setHint(false), 1500);
    };
    if (touch) m.getContainer().addEventListener('touchmove', swiped, { passive: true });
    setMap(m);
    setLayer(stars);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(hintTimer);
      m.getContainer().removeEventListener('touchmove', swiped);
      m.remove();
      stars.remove();
      tiles.current = null;
      fitted.current = '';
      setMap(null);
      setLayer(null);
      setPlaced(false);
    };
  }, []);

  // the streets, unless hidden: then no tile is asked for
  useEffect(() => {
    const t = tiles.current;
    if (!map || !t) return;
    if (streets) t.addTo(map);
    else {
      t.remove();
      setTilesFailed(false);
    }
  }, [map, streets]);
  const sky = !streets || tilesFailed;
  useEffect(() => {
    map?.getContainer().classList.toggle('sky', sky);
  }, [map, sky]);

  // the view: the main area to start with, and again for another person or when nothing is left in view
  const main = data.areas[0];
  const fitFor = `${who ?? ''}|${main?.key ?? ''}`;
  useEffect(() => {
    if (!map || !main) return;
    const lost = placed && !data.places.some((p) => map.getBounds().contains([p.lat, p.lng]));
    if (fitted.current === fitFor && !lost) return;
    map.fitBounds(boundsOf(main.places), { ...FIT, animate: placed });
    fitted.current = fitFor;
    setPlaced(true);
  }, [map, main, fitFor, data, placed]);

  useEffect(() => {
    if (map && width) map.invalidateSize();
  }, [map, width]);

  // a new view starts afresh
  useEffect(() => {
    setPicked(null);
    hideTip.current();
  }, [mode, who, data]);

  const pintsAt = replay.pintsAt;
  const placeStars = useMemo<Star[]>(
    () =>
      data.places.map((p) => ({
        id: p.venue.id,
        name: p.venue.name,
        lat: p.lat,
        lng: p.lng,
        pints: pintsAt ? (pintsAt.get(p.venue.id) ?? 0) : p.pints,
        final: p.pints,
        top: p.top,
        place: p,
      })),
    [data, pintsAt],
  );
  const areaStars = useMemo<Star[]>(
    () =>
      data.areas.map((a) => ({
        id: `area:${a.key}`,
        name: a.name,
        lat: a.lat,
        lng: a.lng,
        pints: a.places.reduce((n, p) => n + (pintsAt ? (pintsAt.get(p.venue.id) ?? 0) : p.pints), 0),
        final: a.pints,
        top: areaTop(a),
        area: a,
      })),
    [data, pintsAt],
  );
  const byArea = useMemo(() => nightsByArea(data), [data]);
  const upTo = replay.upTo;
  const nightsSoFar = useMemo(() => [...byArea.values()].flat().filter((n) => !upTo || n.day <= upTo), [byArea, upTo]);
  const walks = useMemo(() => walksOf(nightsSoFar), [nightsSoFar]);
  const maxWalk = Math.max(1, ...walks.map((w) => w.nights));

  // where everything is on screen now (nothing until the map has a view)
  const live = map && placed && width > 0 ? map : null;
  const size = live ? live.getSize() : L.point(0, 0);
  const [w, h] = [size.x, size.y];
  const zoom = live ? live.getZoom() : 0;
  const zoomedOut = live != null && zoom < AREA_ZOOM;
  const bounds = live ? live.getBounds() : null;
  const inView = bounds && !zoomedOut ? areaInView(data.areas, (lat, lng) => bounds.contains([lat, lng])) : null;
  const view: Mode = zoomedOut && mode === 'nights' ? 'stars' : mode;
  const near = (x: number, y: number, pad: number) => x > -pad && y > -pad && x < w + pad && y < h + pad;
  const at = (lat: number, lng: number) => live!.latLngToContainerPoint([lat, lng]);

  const all = zoomedOut ? areaStars : placeStars;
  const maxFinal = Math.max(1e-9, ...all.map((s) => s.final));
  const radius = (s: Star) => (s.pints > 0 ? (view === 'nights' ? NODE_R : R_MIN + (R_MAX - R_MIN) * Math.sqrt(s.pints / maxFinal)) : 0);
  // the biggest first, so a small star is never hidden under a big one
  const drawn: Drawn[] = live
    ? [...all]
        .sort((a, b) => b.final - a.final)
        .flatMap((s) => {
          const r = radius(s);
          if (!r) return [];
          const p = at(s.lat, s.lng);
          return near(p.x, p.y, r + EDGE) ? [{ s, x: p.x, y: p.y, r }] : [];
        })
    : [];
  const placeAt = new Map(placeStars.map((s) => [s.id, s]));
  const lines =
    live && !zoomedOut && view !== 'heat'
      ? walks.flatMap((wk) => {
          const [a, b] = [placeAt.get(wk.a), placeAt.get(wk.b)];
          if (!a || !b) return [];
          const [pa, pb] = [at(a.lat, a.lng), at(b.lat, b.lng)];
          const off = Math.max(pa.x, pb.x) < -EDGE || Math.min(pa.x, pb.x) > w + EDGE || Math.max(pa.y, pb.y) < -EDGE || Math.min(pa.y, pb.y) > h + EDGE;
          return off ? [] : [{ wk, a, b, pa, pb }];
        })
      : [];

  // heat: hexagons fixed to the map's own pixels, so they keep still as it moves
  const hexSize = Math.max(14, Math.min(26, w / 14));
  let hexes: Array<Hex<Star>> = [];
  if (live && view === 'heat') {
    const origin = live.getPixelOrigin();
    const bins = hexBins(
      placeStars.map((s) => {
        const p = live.project([s.lat, s.lng], zoom);
        return { x: p.x, y: p.y, pints: s.pints, item: s };
      }),
      hexSize,
    );
    hexes = bins.map((b) => {
      const p = live.layerPointToContainerPoint(L.point(b.x, b.y).subtract(origin));
      return { ...b, x: p.x, y: p.y };
    });
  }
  const maxHex = Math.max(0, ...hexes.map((x) => x.pints));
  hexes = hexes.filter((x) => near(x.x, x.y, hexSize));

  const mpp = live ? metresPerPixel(live.getCenter().lat, zoom) : 1;
  const scale = scaleBar(mpp, w);
  const blocked: Box[] = [[w - 48, 0, w, 80], ...(upTo ? [[0, 0, 170, 46] as Box] : [])];
  const labels =
    view === 'heat'
      ? []
      : placeLabels(
          drawn
            .filter((d) => near(d.x, d.y, 0))
            .slice(0, zoomedOut ? 8 : LABELS)
            .map((d) => ({ id: d.s.id, x: d.x, y: d.y, r: d.r, text: zoomedOut ? `${d.s.name} · ${pintsText(d.s.pints)}` : d.s.name })),
          drawn.map((d) => ({ id: d.s.id, x: d.x, y: d.y, r: d.r })),
          [2, 2, w - 2, h - 30],
          blocked,
        );

  const nameOf = (id: string) => profiles.find((p) => p.id === id)?.display_name ?? 'Someone';
  const colour = (s: Star) => placeColour({ top: s.top } as MapPlace, who, profiles);
  const walkColour = who ? placeColour({ top: null } as MapPlace, who, profiles) : 'var(--group)';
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
  const showStar = (d: Drawn) => show(d.x, d.y - Math.max(d.r, 6), starTip(d.s));
  const pickStar = (d: Drawn) => {
    showStar(d);
    setPicked(d.s.id);
  };
  const pickedStar = picked ? (placeAt.get(picked) ?? areaStars.find((s) => s.id === picked)) : undefined;
  const fitTo = (ps: Array<{ lat: number; lng: number }>) => map?.fitBounds(boundsOf(ps), FIT);

  const areaNights = inView ? (byArea.get(inView.key) ?? []).filter((n) => !upTo || n.day <= upTo) : [];
  const areaWalks = walksOf(areaNights);
  const longest = longestNight(areaNights);
  const walked = areaWalks[0];
  const legend = regularsLegend(data, profiles, who);
  const total = placeStars.reduce((n, s) => n + s.pints, 0);

  const stars =
    live && layer
      ? createPortal(
          <svg
            width={w}
            height={h}
            className={zooming ? 'zooming' : undefined}
            role="img"
            aria-label={`${zoomedOut ? 'Every area' : inView ? `The places in ${inView.name}` : 'The places'} on a map. The table has the same numbers.`}
          >
            {/* heat: hexagons of pints, a 2px gap between them */}
            {hexes.map((x) => (
              <polygon
                key={x.key}
                className="mark hex"
                points={hexPoints(x.x, x.y, hexSize)}
                fill={seqColor(x.pints, maxHex)}
                onPointerEnter={(e) => e.pointerType === 'mouse' && show(x.x, x.y - hexSize, hexTip(x))}
                onClick={() => show(x.x, x.y - hexSize, hexTip(x))}
              />
            ))}
            {view === 'heat' &&
              drawn.map((d) => (
                <circle key={d.s.id} className="heat-place" cx={d.x} cy={d.y} r={1.6} />
              ))}
            {/* nights out: faint under the stars, the picture itself in Nights out */}
            {lines.map(({ wk, a, b, pa, pb }) => {
              const sw = view === 'nights' ? 1.5 + 4.5 * Math.sqrt(wk.nights / maxWalk) : 1 + 1.5 * Math.sqrt(wk.nights / maxWalk);
              const open = () =>
                show(
                  (pa.x + pb.x) / 2,
                  Math.min(pa.y, pb.y),
                  <TipRows title={`${a.name} – ${b.name}`} rows={[{ label: wk.nights === 1 ? 'night out' : 'nights out', value: int(wk.nights) }]} />,
                );
              return (
                <g key={`${wk.a}|${wk.b}`}>
                  <line
                    className={view === 'nights' ? 'walk' : 'walk faint'}
                    x1={pa.x}
                    y1={pa.y}
                    x2={pb.x}
                    y2={pb.y}
                    strokeWidth={sw}
                    style={view === 'nights' ? { stroke: walkColour } : undefined}
                  />
                  {view === 'nights' && (
                    <line
                      className="hit-line"
                      x1={pa.x}
                      y1={pa.y}
                      x2={pb.x}
                      y2={pb.y}
                      onPointerEnter={(e) => e.pointerType === 'mouse' && open()}
                      onClick={open}
                    />
                  )}
                </g>
              );
            })}
            {view !== 'heat' &&
              drawn.map((d) => (
                <g key={d.s.id}>
                  <circle
                    className={`mark star${picked === d.s.id ? ' picked' : ''}`}
                    cx={d.x}
                    cy={d.y}
                    r={d.r}
                    fill={view === 'nights' ? 'var(--surface)' : colour(d.s)}
                    style={view === 'nights' ? { stroke: 'var(--ink-2)', strokeWidth: 1.5 } : undefined}
                  />
                  <circle
                    className="hit"
                    data-star={d.s.name}
                    cx={d.x}
                    cy={d.y}
                    r={Math.max(d.r, 12)}
                    onPointerEnter={(e) => e.pointerType === 'mouse' && showStar(d)}
                    onClick={() => pickStar(d)}
                  />
                </g>
              ))}
            {labels.map((l) => (
              <text key={l.id} className="star-label" x={l.x} y={l.y} textAnchor={l.anchor}>
                {l.text}
              </text>
            ))}
            <g className="scale-bar" transform={`translate(12 ${h - 14})`}>
              <path d={`M0 -5V0H${scale.px.toFixed(1)}V-5`} />
              <text x={scale.px / 2} y={-8} textAnchor="middle">
                {scale.label}
              </text>
            </g>
            {upTo && (
              <g className="replay-date">
                <text x={12} y={22} className="label-strong">
                  {dayName(upTo)}
                </text>
                <text x={12} y={38}>
                  {pintsText(total)} so far
                </text>
              </g>
            )}
          </svg>,
          layer,
        )
      : null;

  return (
    <div className="stack" style={{ gap: 10 }}>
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
      {data.areas.length > 1 && (
        <div className="chips" role="group" aria-label="Area">
          {data.areas.map((a) => (
            <button key={a.key} className="chip" aria-pressed={!zoomedOut && inView?.key === a.key} onClick={() => fitTo(a.places)}>
              {a.name}
            </button>
          ))}
          <button className="chip" aria-pressed={zoomedOut} onClick={() => fitTo(data.places)}>
            All of them
          </button>
        </div>
      )}
      {view === 'heat' ? (
        <>
          <div className="small muted">The pints, added up in patches about {patchText(hexSize, mpp)} across.</div>
          <SeqLegend max={maxHex} unit="pints" format={pints} />
        </>
      ) : mode === 'nights' && !zoomedOut ? (
        <div className="small muted">
          {lines.length || areaWalks.length
            ? 'A line joins two places drunk at one after the other on the same night; the thicker, the more nights.'
            : 'No nights out at two or more places here yet.'}
        </div>
      ) : (
        <>
          <div className="small muted">
            {zoomedOut
              ? `Zoomed out, each star is a whole area${mode === 'nights' ? '. Zoom in to one to see its nights out.' : ': the bigger, the more pints.'}`
              : `Each star is a place: the bigger, the more pints${lines.length ? '; lines join places drunk at on the same night' : ''}.`}
            {legend.length ? ' The colour is whoever’s had the most there.' : ''}
          </div>
          {legend.length > 0 && <Legend items={legend} />}
        </>
      )}
      <div className="chart constellation" ref={wrap} onPointerLeave={hide}>
        <div ref={box} className="star-map" role="region" aria-label={`Map of ${int(data.places.length)} places. The table has the same numbers.`} />
        {stars}
        <div className={`map-hint${hint ? ' on' : ''}`} aria-hidden="true">
          Use two fingers to move the map
        </div>
        <TipBox tip={tip} width={width} />
      </div>
      {streets && tilesFailed && <Banner kind="warn">The street map didn’t load (no signal?). The stars are still shown.</Banner>}
      <div className="spread" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {replay.days > 1 && (
            <button className="btn small" onClick={replay.playing ? replay.stop : replay.play}>
              <Icon name={replay.playing ? 'stop' : 'play'} size={16} />
              {replay.playing ? 'Stop' : 'Replay the season'}
            </button>
          )}
          <button className="btn small ghost" onClick={() => setStreets(!streets)}>
            {streets ? 'Hide the streets' : 'Show the streets'}
          </button>
        </div>
        {pickedStar?.place && (
          <a className="small" href={`#/place/${pickedStar.place.venue.id}`}>
            Open {pickedStar.name} ›
          </a>
        )}
        {pickedStar?.area && (
          <button className="btn small ghost" onClick={() => fitTo(pickedStar.area!.places)}>
            Zoom in to {pickedStar.name}
          </button>
        )}
      </div>
      {mode === 'nights' && inView && longest && (
        <p className="small muted" style={{ margin: 0 }}>
          {plural(areaNights.length, 'night')} out at two or more places in {inView.name}. The longest: {int(longest.places)} places on{' '}
          {dayName(longest.night.day)}
          {who ? '' : ` (${nameOf(longest.night.user)})`}.
          {walked ? ` Most walked: ${placeAt.get(walked.a)?.name} – ${placeAt.get(walked.b)?.name}, ${plural(walked.nights, 'night')}.` : ''}
        </p>
      )}
    </div>
  );
}

const plural = (n: number, one: string) => `${int(n)} ${n === 1 ? one : `${one}s`}`;

function hexTip(x: Hex<Star>): ReactNode {
  const names = [...x.items].sort((a, b) => b.pints - a.pints).map((s) => s.name);
  return (
    <TipRows
      title={names.length === 1 ? names[0] : `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''}`}
      rows={[{ label: x.pints === 1 ? 'pint' : 'pints', value: pints(x.pints) }]}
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
