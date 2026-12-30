// Small SVG/HTML charts, built to one spec: thin marks (bars ≤24px, 4px
// rounded data-end, square at the baseline, 2px surface gaps), 2px lines,
// hairline solid grid, text in text colours, a legend for 2+ series, a
// tooltip on hover/tap/focus for every mark, and a table view for every chart.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { compact, int } from '../lib/format';

// ------------------------------------------------------------------ shared

export interface SeriesDef {
  key: string;
  label: string;
  color: string; // a CSS colour, normally var(--series-N)
}

export interface TableDef {
  head: string[];
  rows: Array<Array<string | number>>;
}

export function useWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((entries) => setW(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function niceTicks(max: number, count = 4): { top: number; step: number } {
  if (!(max > 0)) return { top: 1, step: 1 };
  const raw = max / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = Math.max(1, (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag);
  return { top: Math.ceil(max / step) * step, step };
}

const tickText = (v: number, top: number) => (top >= 10_000 ? compact(v) : int(v));

export interface Tip {
  x: number;
  y: number;
  content: ReactNode;
}

/** One tooltip per chart, positioned inside the chart box and kept on screen. */
export function useTip(box: RefObject<HTMLElement | null>) {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    if (!tip) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setTip(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tip, box]);
  return { tip, show: (x: number, y: number, content: ReactNode) => setTip({ x, y, content }), hide: () => setTip(null) };
}

export function TipBox({ tip, width }: { tip: Tip | null; width: number }) {
  if (!tip) return null;
  const half = 80;
  const left = Math.min(Math.max(tip.x, half), Math.max(half, width - half));
  return (
    <div className="tooltip" role="status" style={{ left, top: tip.y, transform: 'translate(-50%, calc(-100% - 10px))' }}>
      {tip.content}
    </div>
  );
}

export function TipRows({ title, rows, total }: { title: string; rows: Array<{ label: string; value: string; color?: string }>; total?: string }) {
  return (
    <>
      <div className="tt-title">{title}</div>
      {rows.map((r) => (
        <div className="tt-row" key={r.label}>
          {r.color && <span className="line-key" style={{ ['--c' as string]: r.color }} />}
          <strong>{r.value}</strong>
          <span className="muted">{r.label}</span>
        </div>
      ))}
      {total && (
        <div className="tt-row" style={{ marginTop: 2 }}>
          <strong>{total}</strong>
          <span className="muted">total</span>
        </div>
      )}
    </>
  );
}

export function Legend({ items, kind = 'rect' }: { items: SeriesDef[]; kind?: 'rect' | 'line' }) {
  return (
    <div className="legend">
      {items.map((s) => (
        <span key={s.key}>
          <span className={kind === 'line' ? 'line-key' : 'swatch'} style={{ ['--c' as string]: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

export function DataTable({ head, rows }: TableDef) {
  return (
    <div className="table-scroll">
      <table className="data">
        <thead>
          <tr>
            {head.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j}>{typeof c === 'number' ? int(c) : c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ChartCard({
  title,
  sub,
  legend,
  legendKind,
  table,
  empty,
  children,
}: {
  title: string;
  sub?: ReactNode;
  legend?: SeriesDef[];
  legendKind?: 'rect' | 'line';
  table?: TableDef;
  empty?: boolean;
  children: ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="card chart-card">
      <div className="chart-head">
        <div style={{ minWidth: 0 }}>
          <h2>{title}</h2>
          {sub && <div className="chart-sub">{sub}</div>}
        </div>
        {table && !empty && (
          <button className="table-toggle" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
            {asTable ? 'Show chart' : 'Show table'}
          </button>
        )}
      </div>
      {empty ? (
        <div className="small muted" style={{ padding: '18px 0 6px' }}>
          Nothing to show yet.
        </div>
      ) : asTable && table ? (
        <DataTable {...table} />
      ) : (
        <>
          {legend && legend.length > 1 && <Legend items={legend} kind={legendKind} />}
          {children}
        </>
      )}
    </section>
  );
}

/** A path for a bar with a rounded data-end (top) and a square baseline. */
function topRounded(x: number, y: number, w: number, h: number, r = 4): string {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

// ------------------------------------------------------------------ columns

export interface ColumnDatum {
  key: string;
  label: string; // used in the tooltip title
  values: Record<string, number>;
}

/**
 * Vertical columns, stacked by series in fixed order. Labels only the tallest
 * column's total; everything else is in the tooltip and the table.
 */
export function Columns({
  data,
  series,
  height = 170,
  xTick,
  unit = '',
  format = int,
}: {
  data: ColumnDatum[];
  series: SeriesDef[];
  height?: number;
  xTick: (i: number) => string | null;
  unit?: string;
  format?: (n: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(ref);
  const [active, setActive] = useState<number | null>(null);
  const m = { l: 30, r: 4, t: 18, b: 22 };
  const pw = Math.max(0, width - m.l - m.r);
  const ph = height - m.t - m.b;
  const totals = data.map((d) => series.reduce((s, se) => s + (d.values[se.key] ?? 0), 0));
  const maxTotal = Math.max(0, ...totals);
  const { top, step } = niceTicks(maxTotal);
  const band = data.length ? pw / data.length : 0;
  const bw = Math.max(1, Math.min(24, band - 2));
  const y = (v: number) => m.t + ph - (v / top) * ph;
  const maxI = totals.indexOf(maxTotal);
  const focusable = data.length <= 31;

  const tipFor = (i: number) => {
    const d = data[i];
    const rows = series
      .filter((s) => series.length === 1 || (d.values[s.key] ?? 0) > 0)
      .map((s) => ({ label: series.length === 1 ? unit || s.label : s.label, value: format(d.values[s.key] ?? 0), color: series.length > 1 ? s.color : undefined }));
    return <TipRows title={d.label} rows={rows} total={series.length > 1 ? format(totals[i]) : undefined} />;
  };
  const onMark = (i: number) => {
    setActive(i);
    show(m.l + i * band + band / 2, y(totals[i]), tipFor(i));
  };
  const off = () => {
    setActive(null);
    hide();
  };

  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);

  return (
    <div className="chart" ref={ref} onPointerLeave={off}>
      {width > 0 && (
        <svg height={height} role="img" aria-label="Column chart; open the table for the values">
          {ticks.map((v) => (
            <g key={v}>
              <line className={v === 0 ? 'axis' : 'grid'} x1={m.l} x2={m.l + pw} y1={y(v)} y2={y(v)} />
              <text x={m.l - 6} y={y(v) + 4} textAnchor="end">
                {tickText(v, top)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = m.l + i * band + (band - bw) / 2;
            let cum = 0;
            const segs: Array<{ key: string; y: number; h: number; color: string }> = [];
            for (const s of series) {
              const v = d.values[s.key] ?? 0;
              if (v <= 0) continue;
              const y0 = y(cum);
              const y1 = y(cum + v);
              // 2px surface gap above each segment that sits on another
              const h = y0 - y1 - (segs.length ? 2 : 0);
              if (h > 0) segs.push({ key: s.key, y: y1, h, color: s.color });
              cum += v;
            }
            return (
              <g key={d.key} className={`mark${active === i ? ' active' : ''}`}>
                {segs.map((sg, j) =>
                  j === segs.length - 1 ? (
                    <path key={sg.key} d={topRounded(x, sg.y, bw, sg.h)} fill={sg.color} />
                  ) : (
                    <rect key={sg.key} x={x} y={sg.y} width={bw} height={sg.h} fill={sg.color} />
                  ),
                )}
              </g>
            );
          })}
          {maxTotal > 0 && (
            <text className="label-strong" x={m.l + maxI * band + band / 2} y={y(maxTotal) - 5} textAnchor="middle">
              {format(maxTotal)}
            </text>
          )}
          {data.map((d, i) => {
            const t = xTick(i);
            return t ? (
              <text key={d.key} x={m.l + i * band + band / 2} y={height - 6} textAnchor="middle">
                {t}
              </text>
            ) : null;
          })}
          {data.map((d, i) => (
            <rect
              key={d.key}
              className="hit"
              x={m.l + i * band}
              y={m.t}
              width={Math.max(band, 1)}
              height={ph}
              tabIndex={focusable ? 0 : undefined}
              aria-label={focusable ? `${d.label}: ${format(totals[i])}` : undefined}
              onPointerEnter={() => onMark(i)}
              onPointerDown={() => onMark(i)}
              onFocus={() => onMark(i)}
              onBlur={off}
            />
          ))}
        </svg>
      )}
      <TipBox tip={tip} width={width} />
    </div>
  );
}

// ------------------------------------------------------------------ line

/**
 * One cumulative line against an even-pace reference to the target.
 * Crosshair snaps to the nearest day.
 */
export function PaceLine({
  values,
  days,
  target,
  dayLabel,
  xTick,
  color = 'var(--group)',
  height = 190,
}: {
  values: number[]; // cumulative, one per elapsed day
  days: number; // length of the whole season
  target: number | null;
  dayLabel: (i: number) => string;
  xTick: (i: number) => string | null;
  color?: string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(ref);
  const [hover, setHover] = useState<number | null>(null);
  const m = { l: 34, r: 34, t: 14, b: 22 };
  const pw = Math.max(0, width - m.l - m.r);
  const ph = height - m.t - m.b;
  const last = values.length - 1;
  const { top, step } = niceTicks(Math.max(target ?? 0, ...values, 1));
  const n = Math.max(days, 2);
  const x = (i: number) => m.l + (i / (n - 1)) * pw;
  const y = (v: number) => m.t + ph - (v / top) * ph;
  const pace = (i: number) => (target ? (target * (i + 1)) / n : 0);
  const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');

  const ticks: number[] = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);

  const onMove = (clientX: number) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || last < 0) return;
    const i = Math.round(((clientX - box.left - m.l) / pw) * (n - 1));
    const at = Math.max(0, Math.min(last, i));
    setHover(at);
    const rows = [{ label: 'different beers', value: int(values[at]), color }];
    if (target) rows.push({ label: 'on an even pace', value: int(Math.round(pace(at))), color: 'var(--deemph)' });
    show(x(at), y(Math.max(values[at], target ? pace(at) : 0)), <TipRows title={dayLabel(at)} rows={rows} />);
  };

  return (
    <div
      className="chart"
      ref={ref}
      onPointerMove={(e) => onMove(e.clientX)}
      onPointerDown={(e) => onMove(e.clientX)}
      onPointerLeave={() => {
        setHover(null);
        hide();
      }}
    >
      {width > 0 && (
        <svg height={height} role="img" aria-label="Line chart; open the table for the values">
          {ticks.map((v) => (
            <g key={v}>
              <line className={v === 0 ? 'axis' : 'grid'} x1={m.l} x2={m.l + pw} y1={y(v)} y2={y(v)} />
              <text x={m.l - 6} y={y(v) + 4} textAnchor="end">
                {tickText(v, top)}
              </text>
            </g>
          ))}
          {Array.from({ length: n }, (_, i) => xTick(i)).map((t, i) =>
            t ? (
              <text key={i} x={x(i)} y={height - 6} textAnchor="middle">
                {t}
              </text>
            ) : null,
          )}
          {target != null && (
            <>
              <line x1={x(0)} y1={y(pace(0))} x2={x(n - 1)} y2={y(target)} stroke="var(--deemph)" strokeWidth={1.5} />
              <text x={x(n - 1) + 4} y={y(target) + 4}>
                {int(target)}
              </text>
            </>
          )}
          {last >= 0 && (
            <>
              <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              <circle cx={x(last)} cy={y(values[last])} r={4} fill={color} stroke="var(--surface)" strokeWidth={2} />
              <text className="label-strong" x={x(last) + 8} y={y(values[last]) + 4}>
                {int(values[last])}
              </text>
            </>
          )}
          {hover != null && (
            <>
              <line className="axis" x1={x(hover)} x2={x(hover)} y1={m.t} y2={m.t + ph} />
              <circle cx={x(hover)} cy={y(values[hover])} r={5} fill={color} stroke="var(--surface)" strokeWidth={2} />
            </>
          )}
        </svg>
      )}
      <TipBox tip={tip} width={width} />
    </div>
  );
}

// ------------------------------------------------------------------ heat

const SEQ_STEPS = 6;
export function seqColor(v: number, max: number): string {
  if (v <= 0 || max <= 0) return 'var(--surface-2)';
  return `var(--seq-${Math.min(SEQ_STEPS, Math.max(1, Math.ceil((v / max) * SEQ_STEPS)))})`;
}

export function SeqLegend({ max, unit, format = int }: { max: number; unit: string; format?: (n: number) => string }) {
  return (
    <div className="legend" aria-label={`Lighter to darker: 0 to ${format(max)} ${unit}`}>
      <span>0</span>
      <span style={{ gap: 2 }}>
        {Array.from({ length: SEQ_STEPS }, (_, i) => (
          <span key={i} className="swatch" style={{ ['--c' as string]: `var(--seq-${i + 1})` }} />
        ))}
      </span>
      <span>
        {format(max)} {unit}
      </span>
    </div>
  );
}

/** A grid of cells (rows × columns) shaded by one hue, light → dark. */
export function Heatmap({
  rows,
  cols,
  values,
  colTick,
  cellTitle,
  unit,
  format = int,
}: {
  rows: string[];
  cols: string[];
  values: number[][];
  colTick: (c: number) => string | null;
  cellTitle: (r: number, c: number) => string;
  unit: string;
  format?: (n: number) => string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const { tip, show, hide } = useTip(ref);
  const m = { l: 32, t: 2, b: 18 };
  const gap = 2;
  const cell = cols.length ? Math.max(4, (width - m.l - gap * cols.length) / cols.length) : 0;
  const height = m.t + rows.length * (cell + gap) + m.b;
  const max = Math.max(0, ...values.flat());
  return (
    <>
      <SeqLegend max={max} unit={unit} format={format} />
      <div className="chart" ref={ref} onPointerLeave={hide}>
        {width > 0 && (
          <svg height={height} role="img" aria-label="Heatmap; open the table for the values">
            {rows.map((r, ri) => (
              <text key={r} x={m.l - 6} y={m.t + ri * (cell + gap) + cell / 2 + 4} textAnchor="end">
                {r}
              </text>
            ))}
            {cols.map((_, ci) => {
              const t = colTick(ci);
              return t ? (
                <text key={ci} x={m.l + ci * (cell + gap) + cell / 2} y={height - 4} textAnchor="middle">
                  {t}
                </text>
              ) : null;
            })}
            {values.map((row, ri) =>
              row.map((v, ci) => {
                const cx = m.l + ci * (cell + gap);
                const cy = m.t + ri * (cell + gap);
                const open = () => show(cx + cell / 2, cy, <TipRows title={cellTitle(ri, ci)} rows={[{ label: unit, value: format(v) }]} />);
                return (
                  <rect
                    key={`${ri}-${ci}`}
                    className="mark"
                    x={cx}
                    y={cy}
                    width={cell}
                    height={cell}
                    rx={2}
                    fill={seqColor(v, max)}
                    onPointerEnter={open}
                    onPointerDown={open}
                  />
                );
              }),
            )}
          </svg>
        )}
        <TipBox tip={tip} width={width} />
      </div>
    </>
  );
}

/** Every day of the season as a week-by-week grid; scrolls sideways, opens at today. */
export function CalendarHeat({
  days,
  values,
  dayTitle,
  unit,
  format = int,
}: {
  days: string[]; // consecutive day keys, starting on any weekday
  values: Map<string, number>;
  dayTitle: (key: string) => string;
  unit: string;
  format?: (n: number) => string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [tipState, setTipState] = useState<Tip | null>(null);
  const cell = 13;
  const gap = 2;
  const m = { l: 22, t: 16 };
  const first = days[0];
  const offset = first ? (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const weeks = Math.ceil((days.length + offset) / 7);
  const width = m.l + weeks * (cell + gap);
  const height = m.t + 7 * (cell + gap);
  const max = Math.max(0, ...values.values());

  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [days.length]);
  useEffect(() => {
    if (!tipState) return;
    const away = (e: PointerEvent) => {
      if (scroller.current && !scroller.current.parentElement?.contains(e.target as Node)) setTipState(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [tipState]);

  const months: Array<{ x: number; label: string }> = [];
  days.forEach((d, i) => {
    if (d.endsWith('-01') || i === 0) {
      const w = Math.floor((i + offset) / 7);
      const label = new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });
      if (!months.length || w * (cell + gap) - months[months.length - 1].x > 24) months.push({ x: w * (cell + gap), label });
    }
  });

  return (
    <>
      <SeqLegend max={max} unit={unit} format={format} />
      <div className="chart" style={{ position: 'relative' }} onPointerLeave={() => setTipState(null)}>
        <div ref={scroller} style={{ overflowX: 'auto', paddingBottom: 4 }}>
          <svg width={width} height={height} role="img" aria-label="Calendar heatmap; open the table for the values" style={{ width }}>
            {['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((t, i) =>
              t ? (
                <text key={i} x={0} y={m.t + i * (cell + gap) + cell - 2}>
                  {t[0]}
                </text>
              ) : null,
            )}
            {months.map((mo) => (
              <text key={mo.x} x={m.l + mo.x} y={10}>
                {mo.label}
              </text>
            ))}
            {days.map((d, i) => {
              const w = Math.floor((i + offset) / 7);
              const r = (i + offset) % 7;
              const v = values.get(d) ?? 0;
              const cx = m.l + w * (cell + gap);
              const cy = m.t + r * (cell + gap);
              const open = () => {
                const sl = scroller.current?.scrollLeft ?? 0;
                setTipState({ x: cx - sl + cell / 2, y: cy, content: <TipRows title={dayTitle(d)} rows={[{ label: unit, value: format(v) }]} /> });
              };
              return (
                <rect
                  key={d}
                  className="mark"
                  x={cx}
                  y={cy}
                  width={cell}
                  height={cell}
                  rx={2}
                  fill={seqColor(v, max)}
                  onPointerEnter={open}
                  onPointerDown={open}
                />
              );
            })}
          </svg>
        </div>
        <TipBox tip={tipState} width={scroller.current?.clientWidth ?? 300} />
      </div>
    </>
  );
}

// ------------------------------------------------------------------ ranked bars

export interface BarItem {
  key: string;
  label: ReactNode;
  sub?: string;
  value: number;
  display?: string;
  tip?: ReactNode;
  href?: string;
  color?: string;
}

/** Ranked horizontal bars with the one number at each bar's tip. */
export function BarList({ items, color = 'var(--group)', max }: { items: BarItem[]; color?: string; max?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const { tip, show, hide } = useTip(ref);
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  const width = ref.current?.clientWidth ?? 300;
  return (
    <div className="chart bar-list" ref={ref} onPointerLeave={hide}>
      {items.map((it) => {
        const open = (e: { currentTarget: HTMLElement }) => {
          if (!it.tip || !ref.current) return;
          const a = e.currentTarget.getBoundingClientRect();
          const b = ref.current.getBoundingClientRect();
          show(a.left - b.left + a.width / 2, a.top - b.top, it.tip);
        };
        const body = (
          <>
            <span className="ellipsis">
              {it.label}
              {it.sub && <span className="muted small"> · {it.sub}</span>}
            </span>
            <span className="bar-value">{it.display ?? int(it.value)}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: `${(it.value / top) * 100}%`, background: it.color ?? color }} />
            </span>
          </>
        );
        return it.href ? (
          <a key={it.key} className="bar-row" href={it.href} style={{ color: 'inherit', textDecoration: 'none' }} onPointerEnter={open} onFocus={open} onBlur={hide}>
            {body}
          </a>
        ) : (
          <div key={it.key} className="bar-row" tabIndex={it.tip ? 0 : undefined} onPointerEnter={open} onPointerDown={open} onFocus={open} onBlur={hide}>
            {body}
          </div>
        );
      })}
      <TipBox tip={tip} width={width} />
    </div>
  );
}
