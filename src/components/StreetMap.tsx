// Option 1: the group's places on a real street map: OpenStreetMap's tiles,
// drawn by Leaflet, with each place a bubble sized by pints’ worth, or a heat
// map of where the pints were. Loaded only when the map screen opens.
//
// OpenStreetMap's tiles are run by volunteers, free for light use like this
// (three phones, no bulk downloading) as long as the map credits them and each
// request says which site it's from. The site sends no referrer anywhere else
// (public/_headers), so the tiles ask for one: the site's address, never a page.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { int, pints } from '../lib/format';
import type { MapArea, MapData, MapPlace } from '../lib/map';
import type { Profile } from '../lib/types';
import { placeColour, regularsLegend } from '../screens/MapScreen';
import { Legend } from './charts';
import { Banner } from './common';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
const R_MIN = 5;
const R_MAX = 22;
const HEAT_R = 30;
const SEQ = 6;
/** Zoomed out further than this, a town's places would sit on top of each other: each area is one bubble. */
const AREA_ZOOM = 11;

const POPUP: L.PopupOptions = { closeButton: false, autoPanPadding: [16, 16], className: 'map-pop' };
const FIT: L.FitBoundsOptions = { padding: [32, 32], maxZoom: 16 };
const boundsOf = (places: MapPlace[]) => L.latLngBounds(places.map((p) => [p.lat, p.lng] as [number, number]));

type Mode = 'bubbles' | 'heat';

export default function StreetMap({ data, profiles, who }: { data: MapData; profiles: Profile[]; who: string | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const pins = useRef<L.LayerGroup | null>(null);
  const heat = useRef<HeatLayer | null>(null);
  const [mode, setMode] = useState<Mode>('bubbles');
  const [area, setArea] = useState<string>(() => data.areas[0]?.name ?? '');
  const [tilesFailed, setTilesFailed] = useState(false);
  const [zoomedOut, setZoomedOut] = useState(false);
  const areaPlaces = useMemo(() => (area === 'all' ? data.places : (data.areas.find((a) => a.name === area)?.places ?? data.areas[0]?.places ?? [])), [area, data]);

  // the map itself, once
  useEffect(() => {
    const m = L.map(box.current!, { zoomSnap: 0.5, attributionControl: false });
    L.control.attribution({ prefix: false }).addTo(m);
    let loaded = 0;
    let failed = 0;
    L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT, referrerPolicy: 'strict-origin-when-cross-origin' })
      .on('loading', () => {
        loaded = 0;
        failed = 0;
      })
      .on('tileload', () => {
        loaded += 1;
        setTilesFailed(false);
      })
      .on('tileerror', () => (failed += 1))
      .on('load', () => setTilesFailed(loaded === 0 && failed > 0))
      .addTo(m);
    pins.current = L.layerGroup().addTo(m);
    heat.current = new HeatLayer();
    m.on('zoomend', () => setZoomedOut(m.getZoom() < AREA_ZOOM));
    map.current = m;
    // the heat map's colours follow the theme
    const redraw = () => heat.current?.draw();
    const dark = window.matchMedia('(prefers-color-scheme: dark)');
    dark.addEventListener('change', redraw);
    const themeWatch = new MutationObserver(redraw);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      dark.removeEventListener('change', redraw);
      themeWatch.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // the places, as bubbles or heat
  useEffect(() => {
    const m = map.current;
    if (!m || !pins.current || !heat.current) return;
    m.closePopup();
    pins.current.clearLayers();
    const max = Math.max(...data.places.map((p) => p.pints));
    if (mode === 'heat') {
      heat.current.setPoints(data.places.map((p) => ({ lat: p.lat, lng: p.lng, w: 0.12 + 0.88 * (p.pints / max) ** 0.7 })));
      if (!m.hasLayer(heat.current)) heat.current.addTo(m);
      // a tap on a spot gives the nearest place's numbers, as a bubble's would
      const tap = (e: L.LeafletMouseEvent) => {
        let best: MapPlace | null = null;
        let near = HEAT_R;
        for (const p of data.places) {
          const d = m.latLngToContainerPoint([p.lat, p.lng]).distanceTo(e.containerPoint);
          if (d < near) [best, near] = [p, d];
        }
        if (best) L.popup(POPUP).setLatLng([best.lat, best.lng]).setContent(popup(best, profiles, who)).openOn(m);
      };
      m.on('click', tap);
      return () => {
        m.off('click', tap);
      };
    }
    if (m.hasLayer(heat.current)) heat.current.remove();
    const bubble = (lat: number, lng: number, size: number, colour: string, label: string, content: () => HTMLElement) => {
      const pin = L.circleMarker([lat, lng], { radius: R_MIN + (R_MAX - R_MIN) * Math.sqrt(size), className: 'beer-pin', bubblingMouseEvents: false });
      pin.bindPopup(content, POPUP);
      // the bubble exists only once the map has a view, so it's coloured when it's added
      pin.on('add', () => {
        const el = pin.getElement() as SVGElement | undefined;
        if (!el) return;
        el.style.fill = colour;
        el.setAttribute('aria-label', label);
      });
      pin.addTo(pins.current!);
    };
    // biggest first, so a small one is never hidden under a big one
    if (zoomedOut) {
      const most = Math.max(...data.areas.map((a) => a.pints));
      for (const a of data.areas) {
        bubble(a.lat, a.lng, a.pints / most, placeColour({ top: areaTop(a) } as MapPlace, who, profiles), `${a.name}: ${pints(a.pints)} pints`, () =>
          areaPopup(a, profiles, who, () => {
            setArea(a.name);
            m.fitBounds(boundsOf(a.places), FIT);
          }),
        );
      }
      return;
    }
    for (const p of data.places) {
      bubble(p.lat, p.lng, p.pints / max, placeColour(p, who, profiles), `${p.venue.name}: ${pints(p.pints)} pints`, () => popup(p, profiles, who));
    }
  }, [data, mode, who, profiles, zoomedOut]);

  // which area is in view
  useEffect(() => {
    const m = map.current;
    if (!m || !areaPlaces.length) return;
    m.fitBounds(boundsOf(areaPlaces), FIT);
  }, [areaPlaces]);

  const legend = regularsLegend(data, profiles, who);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="segmented" role="group" aria-label="Show the pints as">
        <button aria-pressed={mode === 'bubbles'} onClick={() => setMode('bubbles')}>
          Bubbles
        </button>
        <button aria-pressed={mode === 'heat'} onClick={() => setMode('heat')}>
          Heat
        </button>
      </div>
      {data.areas.length > 1 && (
        <div className="chips" role="group" aria-label="Area">
          {data.areas.map((a) => (
            <button key={a.key} className="chip" aria-pressed={area === a.name} onClick={() => setArea(a.name)}>
              {a.name}
            </button>
          ))}
          <button className="chip" aria-pressed={area === 'all'} onClick={() => setArea('all')}>
            All of them
          </button>
        </div>
      )}
      {mode === 'heat' ? (
        <>
          <div className="small muted">The more pints, the stronger the colour. Tap a spot for its numbers.</div>
          <div className="legend" aria-label="The colour scale, from fewer pints to more">
            <span>Fewer pints</span>
            <span style={{ gap: 2 }}>
              {Array.from({ length: SEQ }, (_, i) => (
                <span key={i} className="swatch" style={{ ['--c' as string]: `var(--seq-${i + 1})` }} />
              ))}
            </span>
            <span>More</span>
          </div>
        </>
      ) : (
        <>
          <div className="small muted">
            Bigger bubble, more pints{zoomedOut ? ' (zoomed out, a bubble is a whole area)' : ''}.{' '}
            {legend.length ? 'The colour is whoever’s had the most there; tap one for its numbers.' : 'Tap one for its numbers.'}
          </div>
          {legend.length > 0 && <Legend items={legend} />}
        </>
      )}
      <div ref={box} className="street-map" role="region" aria-label={`Street map of ${int(data.places.length)} places. The table has the same numbers.`} />
      {tilesFailed && <Banner kind="warn">The street map didn’t load (no signal?). The places are still shown.</Banner>}
    </div>
  );
}

/** Who has had the most pints across an area's places; null when two tie. */
function areaTop(a: MapArea): string | null {
  const by: Record<string, number> = {};
  for (const p of a.places) for (const [id, n] of Object.entries(p.byPerson)) by[id] = (by[id] ?? 0) + n;
  const ranked = Object.entries(by).sort((x, y) => y[1] - x[1]);
  return ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1] + 1e-9) ? ranked[0][0] : null;
}

/** A popup's lines, built from text nodes (names are typed by people, so never as HTML). */
function popupBox(title: string) {
  const el = document.createElement('div');
  const add = (tag: string, className: string, text: string, parent: HTMLElement = el) => {
    const child = document.createElement(tag);
    child.className = className;
    child.textContent = text;
    parent.appendChild(child);
    return child;
  };
  add('div', 'tt-title', title);
  const row = (value: string, label: string) => {
    const r = add('div', 'tt-row', '');
    add('strong', '', value, r);
    add('span', 'muted', label, r);
  };
  return { el, add, row };
}

function topRow(row: (value: string, label: string) => void, top: string | null, profiles: Profile[]) {
  if (top) row(profiles.find((x) => x.id === top)?.display_name ?? 'Someone', 'has had the most');
  else row('Tied', 'for the most');
}

function popup(p: MapPlace, profiles: Profile[], who: string | null): HTMLElement {
  const { el, add, row } = popupBox(p.venue.name);
  row(pints(p.pints), p.pints === 1 ? 'pint' : 'pints');
  row(int(p.newBeers), p.newBeers === 1 ? 'beer new to the group' : 'beers new to the group');
  row(int(p.visits), p.visits === 1 ? 'visit' : 'visits');
  if (!who) topRow(row, p.top, profiles);
  const a = add('a', 'map-pop-link', 'Open the place') as HTMLAnchorElement;
  a.href = `#/place/${p.venue.id}`;
  return el;
}

function areaPopup(a: MapArea, profiles: Profile[], who: string | null, zoomIn: () => void): HTMLElement {
  const { el, add, row } = popupBox(a.name);
  const newBeers = a.places.reduce((n, p) => n + p.newBeers, 0);
  row(pints(a.pints), a.pints === 1 ? 'pint' : 'pints');
  row(int(a.places.length), a.places.length === 1 ? 'place' : 'places');
  row(int(newBeers), newBeers === 1 ? 'beer new to the group' : 'beers new to the group');
  if (!who) topRow(row, areaTop(a), profiles);
  const b = add('button', 'map-pop-link', 'Zoom in');
  b.addEventListener('click', zoomIn);
  return el;
}

/** A heat map on a canvas over the map: soft spots weighted by pints, shaded with the --seq ramp. */
class HeatLayer extends L.Layer {
  private canvas = L.DomUtil.create('canvas', 'map-heat leaflet-zoom-hide') as HTMLCanvasElement;
  private points: Array<{ lat: number; lng: number; w: number }> = [];
  private host: L.Map | null = null;

  onAdd(map: L.Map) {
    this.host = map;
    map.getPanes().overlayPane.appendChild(this.canvas);
    map.on('moveend zoomend resize viewreset', this.draw, this);
    this.draw();
    return this;
  }

  onRemove(map: L.Map) {
    this.canvas.remove();
    map.off('moveend zoomend resize viewreset', this.draw, this);
    this.host = null;
    return this;
  }

  setPoints(points: Array<{ lat: number; lng: number; w: number }>) {
    this.points = points;
    this.draw();
  }

  draw() {
    const map = this.host;
    if (!map) return;
    const size = map.getSize();
    if (!size.x || !size.y) return; // not laid out (hidden, or closing)
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = this.canvas;
    L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
    c.width = Math.round(size.x * dpr);
    c.height = Math.round(size.y * dpr);
    c.style.width = `${size.x}px`;
    c.style.height = `${size.y}px`;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (const p of this.points) {
      const pt = map.latLngToContainerPoint([p.lat, p.lng]);
      if (pt.x < -HEAT_R || pt.y < -HEAT_R || pt.x > size.x + HEAT_R || pt.y > size.y + HEAT_R) continue;
      const g = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, HEAT_R);
      g.addColorStop(0, `rgba(0,0,0,${p.w})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(pt.x - HEAT_R, pt.y - HEAT_R, HEAT_R * 2, HEAT_R * 2);
    }
    // how much has piled up at each pixel picks its shade
    const img = ctx.getImageData(0, 0, c.width, c.height);
    const px = img.data;
    const pal = palette();
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3];
      if (!a) continue;
      px[i] = pal[a * 4];
      px[i + 1] = pal[a * 4 + 1];
      px[i + 2] = pal[a * 4 + 2];
      px[i + 3] = pal[a * 4 + 3];
    }
    ctx.putImageData(img, 0, 0);
  }
}

/** 256 RGBA steps through --seq-1…--seq-6, fading in from clear so spots have soft edges. */
function palette(): Uint8ClampedArray {
  const css = getComputedStyle(document.documentElement);
  const stops = Array.from({ length: SEQ }, (_, i) => hex(css.getPropertyValue(`--seq-${i + 1}`).trim()));
  const out = new Uint8ClampedArray(256 * 4);
  for (let a = 0; a < 256; a++) {
    const t = a / 255;
    const at = t * (SEQ - 1);
    const i = Math.min(SEQ - 2, Math.floor(at));
    const f = at - i;
    for (let k = 0; k < 3; k++) out[a * 4 + k] = stops[i][k] + (stops[i + 1][k] - stops[i][k]) * f;
    out[a * 4 + 3] = 255 * Math.min(0.85, t * 1.5);
  }
  return out;
}

function hex(s: string): [number, number, number] {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [37, 125, 224];
}
