import { useState } from 'react';
import { BarList, CalendarHeat, ChartCard, Columns, Heatmap, PaceLine, TipRows, type ColumnDatum, type SeriesDef } from '../components/charts';
import { Avatar, Empty, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { dayKeyLabel, dec1, int, money, pints } from '../lib/format';
import { useStats } from '../lib/hooks';
import { currentSeason, type Season, type Stats } from '../lib/stats';
import { DOW_LONG, DOW_SHORT } from '../lib/time';
import { useApp } from '../lib/store';
import type { Profile } from '../lib/types';

// Hours run from the start of a "beer day" (04:00) so a night out stays in one piece.
const HOUR_ORDER = Array.from({ length: 24 }, (_, i) => (i + 4) % 24);
const hh = (h: number) => String(h).padStart(2, '0');

export function peopleSeries(profiles: Profile[]): SeriesDef[] {
  return profiles.map((p) => ({ key: p.id, label: p.display_name, color: `var(--series-${p.colour_slot})` }));
}

export function StatsScreen() {
  const s = useApp((st) => st.data.settings);
  const [season, setSeason] = useState<Season>(() => (s ? currentSeason(s) : 'practice'));
  const { view, stats } = useStats(season);

  return (
    <>
      <Topbar title="Stats" />
      {s && (
        <div className="segmented" role="group" aria-label="Which logs" style={{ marginBottom: 14 }}>
          <button aria-pressed={season === 'challenge'} onClick={() => setSeason('challenge')}>
            The challenge
          </button>
          <button aria-pressed={season === 'practice'} onClick={() => setSeason('practice')}>
            Practice run
          </button>
        </div>
      )}
      {!stats || !s ? (
        <div className="card">
          <Empty icon="chart" title="No data yet" />
        </div>
      ) : stats.enriched.length === 0 ? (
        <div className="card">
          <Empty icon="chart" title={season === 'challenge' ? 'The challenge hasn’t started yet' : 'No practice logs'}>
            {season === 'challenge' ? `Counting starts ${dayKeyLabel(s.starts_at.slice(0, 10))}.` : 'Logs from before the start show here.'}
          </Empty>
        </div>
      ) : (
        <StatsBody stats={stats} profiles={view.profiles} me={view.me} />
      )}
    </>
  );
}

function StatsBody({ stats, profiles, me }: { stats: Stats; profiles: Profile[]; me: string | null }) {
  const series = peopleSeries(profiles);
  const totalPints = stats.enriched.reduce((sum, e) => sum + e.pints, 0);

  // ---- pace / cumulative
  const days = stats.season === 'challenge' ? stats.dayLabels.length : stats.cumulative.length;
  const cumValues = stats.cumulative.map((c) => c.value);
  const labels = stats.season === 'challenge' ? stats.dayLabels : stats.cumulative.map((c) => c.day);
  const monthTick = (i: number) => {
    const d = labels[i];
    if (!d) return null;
    if (days > 60) return d.endsWith('-01') && Number(d.slice(5, 7)) % 2 === 1 ? dayKeyLabel(d).split(' ')[1] : null;
    return i % 7 === 0 ? dayKeyLabel(d) : null;
  };

  // ---- columns data
  const weekly: ColumnDatum[] = stats.weekly.map((w) => ({ key: w.week, label: `Week of ${dayKeyLabel(w.week)}`, values: w.byPerson }));
  const dow: ColumnDatum[] = stats.dow.map((v, i) => ({ key: DOW_SHORT[i], label: DOW_LONG[i], values: v }));
  const hours: ColumnDatum[] = HOUR_ORDER.map((h) => ({ key: String(h), label: `${hh(h)}:00–${hh((h + 1) % 24)}:00`, values: stats.hours[h] }));
  const ratings: ColumnDatum[] = Array.from({ length: 10 }, (_, i) => ({
    key: String(i + 1),
    label: `Rated ${i + 1}`,
    values: Object.fromEntries(stats.people.map((p) => [p.profile.id, p.ratingHist[i]])),
  }));
  const abv: ColumnDatum[] = stats.abvBins.map((b) => ({ key: b.short, label: `${b.label} ABV`, values: { n: b.count } }));
  const heat = HOUR_ORDER.map((h) => h);
  const calendarDays = stats.cumulative.map((c) => c.day);

  const bestBeers = stats.beerScores.slice(0, 10);
  const worstBeers = [...stats.beerScores].reverse().slice(0, 5);
  const divisive = stats.beerScores.filter((b) => b.raters >= 2 && b.spread >= 2).sort((a, b) => b.spread - a.spread).slice(0, 5);
  const name = (id: string) => profiles.find((p) => p.id === id)?.display_name ?? '?';

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="tiles two" style={{ marginTop: 0 }}>
        <Tile label="Different beers" value={int(stats.groupUniques)} />
        <Tile label="Pints’ worth" value={pints(totalPints)} sub="a third counts as 0.3" />
      </div>

      <ChartCard
        title={stats.season === 'challenge' ? 'Different beers vs target' : 'Different beers, practice run'}
        sub={stats.pace ? `Grey line: an even pace to ${int(stats.pace.target)}` : undefined}
        table={{
          head: ['Day', 'Different beers'],
          rows: stats.cumulative.filter((_, i, a) => i === a.length - 1 || i % 7 === 0).map((c) => [dayKeyLabel(c.day), c.value]),
        }}
      >
        <PaceLine
          values={cumValues}
          days={Math.max(days, 2)}
          target={stats.pace ? stats.pace.target : null}
          dayLabel={(i) => dayKeyLabel(labels[i])}
          xTick={monthTick}
        />
      </ChartCard>

      <section className="card">
        <h2>Leaderboard</h2>
        <div className="chart-sub">Finds add up to the group total. “Different” counts every beer you’ve had once.</div>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Who</th>
                <th scope="col">Finds</th>
                <th scope="col">Different</th>
                <th scope="col">Only you</th>
                <th scope="col">Pints</th>
                <th scope="col">Avg</th>
                <th scope="col">Streak now / best</th>
                <th scope="col">Units</th>
              </tr>
            </thead>
            <tbody>
              {stats.people.map((p) => (
                <tr key={p.profile.id}>
                  <td>
                    <a href={`#/person/${p.profile.id}`} className="row" style={{ color: 'inherit', textDecoration: 'none', gap: 6 }}>
                      <Avatar profile={p.profile} size="sm" />
                      {p.profile.display_name}
                      {p.profile.id === me ? ' (you)' : ''}
                    </a>
                  </td>
                  <td>{int(p.firstFinds)}</td>
                  <td>{int(p.uniques)}</td>
                  <td>{int(p.exclusives)}</td>
                  <td>{pints(p.pints)}</td>
                  <td>{p.avgRating == null ? '–' : dec1(p.avgRating)}</td>
                  <td>
                    {int(p.currentStreak)} / {int(p.bestStreak)}
                  </td>
                  <td>{int(Math.round(p.units))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="small muted" style={{ marginTop: 8 }}>
          Only you: beers nobody else has had. Streak: days in a row on which you had a beer new to you.
        </div>
      </section>

      <ChartCard
        title="New beers each week"
        sub="Who found them first"
        legend={series}
        empty={!weekly.length}
        table={{ head: ['Week of', ...series.map((s) => s.label), 'Total'], rows: weekly.map((w) => rowOf(dayKeyLabel(w.key), series, w.values)) }}
      >
        <Columns data={weekly} series={series} xTick={(i) => (i % Math.max(1, Math.ceil(weekly.length / 6)) === 0 ? dayKeyLabel(weekly[i].key) : null)} />
      </ChartCard>

      <ChartCard
        title="Pints by day of the week"
        sub="Pints’ worth. A drink after midnight counts for the night before."
        legend={series}
        table={{ head: ['Day', ...series.map((s) => s.label), 'Total'], rows: dow.map((d) => rowOf(d.label, series, d.values, pints)) }}
      >
        <Columns data={dow} series={series} xTick={(i) => DOW_SHORT[i]} format={pints} />
      </ChartCard>

      <ChartCard
        title="Pints by time of day"
        legend={series}
        table={{ head: ['Hour', ...series.map((s) => s.label), 'Total'], rows: hours.map((d) => rowOf(d.label, series, d.values, pints)) }}
      >
        <Columns data={hours} series={series} xTick={(i) => (i % 4 === 0 ? hh(HOUR_ORDER[i]) : null)} format={pints} />
      </ChartCard>

      <ChartCard
        title="When you drink"
        sub="Everyone’s pints, by day and hour"
        table={{
          head: ['Day', ...heat.filter((_, i) => i % 3 === 0).map((h) => `${hh(h)}–${hh((h + 3) % 24)}`)],
          rows: stats.dowHour.map((row, d) => [
            DOW_SHORT[d],
            ...heat.filter((_, i) => i % 3 === 0).map((h) => pints(row[h] + row[(h + 1) % 24] + row[(h + 2) % 24])),
          ]),
        }}
      >
        <Heatmap
          rows={DOW_SHORT}
          cols={heat.map(String)}
          values={stats.dowHour.map((row) => heat.map((h) => row[h]))}
          colTick={(c) => (c % 4 === 0 ? hh(heat[c]) : null)}
          cellTitle={(r, c) => `${DOW_LONG[r]} ${hh(heat[c])}:00`}
          unit="pints"
          format={pints}
        />
      </ChartCard>

      <ChartCard
        title="Every day"
        sub="Pints per day (4am to 4am)"
        empty={!calendarDays.length}
        table={{
          head: ['Day', 'Pints'],
          rows: calendarDays.filter((d) => stats.calendar.get(d)).map((d) => [dayKeyLabel(d), pints(stats.calendar.get(d) ?? 0)]),
        }}
      >
        <CalendarHeat days={calendarDays} values={stats.calendar} dayTitle={(d) => dayKeyLabel(d)} unit="pints" format={pints} />
      </ChartCard>

      <ChartCard
        title="Best beers"
        sub="Average of each person’s average, so one generous rater can’t skew it"
        empty={!bestBeers.length}
        table={{
          head: ['Beer', 'Score', 'Raters', ...series.map((s) => s.label)],
          rows: stats.beerScores.slice(0, 50).map((b) => [b.beer.name, dec1(b.score), b.raters, ...series.map((s) => (b.byPerson[s.key] == null ? '–' : dec1(b.byPerson[s.key])))]),
        }}
      >
        <BarList
          max={10}
          items={bestBeers.map((b) => ({
            key: b.beer.id,
            label: b.beer.name,
            sub: b.beer.brewery,
            value: b.score,
            display: dec1(b.score),
            href: `#/beer/${b.beer.id}`,
            tip: (
              <TipRows
                title={b.beer.name}
                rows={Object.entries(b.byPerson).map(([uid, r]) => ({ label: name(uid), value: dec1(r), color: series.find((s) => s.key === uid)?.color }))}
              />
            ),
          }))}
        />
      </ChartCard>

      {divisive.length > 0 && (
        <ChartCard
          title="Most divisive"
          sub="Biggest gap between your ratings"
          table={{ head: ['Beer', 'Gap', ...series.map((s) => s.label)], rows: divisive.map((b) => [b.beer.name, dec1(b.spread), ...series.map((s) => (b.byPerson[s.key] == null ? '–' : dec1(b.byPerson[s.key])))]) }}
        >
          <BarList
            max={9}
            items={divisive.map((b) => ({
              key: b.beer.id,
              label: b.beer.name,
              value: b.spread,
              display: `±${dec1(b.spread)}`,
              href: `#/beer/${b.beer.id}`,
              tip: (
                <TipRows
                  title={b.beer.name}
                  rows={Object.entries(b.byPerson).map(([uid, r]) => ({ label: name(uid), value: dec1(r), color: series.find((s) => s.key === uid)?.color }))}
                />
              ),
            }))}
          />
        </ChartCard>
      )}

      {stats.beerScores.length >= 10 && (
        <ChartCard title="Worst beers" sub="Drain pours" table={{ head: ['Beer', 'Score'], rows: worstBeers.map((b) => [b.beer.name, dec1(b.score)]) }}>
          <BarList max={10} items={worstBeers.map((b) => ({ key: b.beer.id, label: b.beer.name, sub: b.beer.brewery, value: b.score, display: dec1(b.score), href: `#/beer/${b.beer.id}` }))} />
        </ChartCard>
      )}

      <ChartCard
        title="Ratings"
        sub="How often each score was given"
        legend={series}
        table={{ head: ['Score', ...series.map((s) => s.label), 'Total'], rows: ratings.map((d) => rowOf(d.key, series, d.values)) }}
      >
        <Columns data={ratings} series={series} xTick={(i) => String(i + 1)} />
      </ChartCard>

      <ChartCard
        title="Styles"
        sub="Different beers in each style family"
        empty={!stats.families.length}
        table={{ head: ['Style', 'Different', 'Avg score'], rows: stats.families.map((f) => [f.family, f.uniques, f.avgScore == null ? '–' : dec1(f.avgScore)]) }}
      >
        <BarList
          items={stats.families.map((f) => ({
            key: f.family,
            label: f.family,
            value: f.uniques,
            tip: <TipRows title={f.family} rows={[{ label: 'different beers', value: int(f.uniques) }, ...(f.avgScore == null ? [] : [{ label: 'average score', value: dec1(f.avgScore) }])]} />,
          }))}
        />
      </ChartCard>

      <ChartCard
        title="Strength"
        sub="Different beers by strength (ABV %). AF = alcohol-free."
        table={{ head: ['ABV', 'Different beers'], rows: stats.abvBins.map((b) => [b.label, b.count]) }}
      >
        <Columns data={abv} series={[{ key: 'n', label: 'Different beers', color: 'var(--group)' }]} unit="different beers" xTick={(i) => stats.abvBins[i].short} />
      </ChartCard>

      <ChartCard
        title="Places"
        sub="Most pints"
        empty={!stats.venues.length}
        table={{ head: ['Place', 'Pints', 'New beers', 'Visits', 'Avg rating'], rows: stats.venues.map((v) => [v.venue.name, pints(v.pints), v.uniques, v.days, dec1(v.avgRating)]) }}
      >
        <BarList
          items={stats.venues.slice(0, 12).map((v) => ({
            key: v.venue.id,
            label: v.venue.name,
            sub: v.uniques ? `${int(v.uniques)} new` : undefined,
            value: v.pints,
            display: pints(v.pints),
            href: `#/place/${v.venue.id}`,
            tip: (
              <TipRows
                title={v.venue.name}
                rows={[
                  { label: 'pints', value: pints(v.pints) },
                  { label: 'new beers', value: int(v.uniques) },
                  { label: 'visits', value: int(v.days) },
                  { label: 'average rating', value: dec1(v.avgRating) },
                ]}
              />
            ),
          }))}
        />
        {stats.venues.some((v) => v.venue.lat != null) && (
          <a className="btn small" href="#/map" style={{ marginTop: 12 }}>
            <Icon name="pin" size={18} /> See them on a map
          </a>
        )}
      </ChartCard>

      <ChartCard
        title="Breweries"
        sub="Different beers from each"
        empty={!stats.breweries.length}
        table={{ head: ['Brewery', 'Different', 'Pints', 'Avg score'], rows: stats.breweries.map((b) => [b.brewery, b.uniques, pints(b.pints), b.avgScore == null ? '–' : dec1(b.avgScore)]) }}
      >
        <BarList
          items={stats.breweries.slice(0, 12).map((b) => ({
            key: b.brewery,
            label: b.brewery,
            value: b.uniques,
            tip: <TipRows title={b.brewery} rows={[{ label: 'different beers', value: int(b.uniques) }, { label: 'pints', value: pints(b.pints) }]} />,
          }))}
        />
      </ChartCard>

      {stats.facts.length > 0 && (
        <section className="card">
          <h2 style={{ marginBottom: 10 }}>Fun facts</h2>
          <div className="fact-grid">
            {stats.facts.map((f) => (
              <div key={f.label} className="tile">
                <div className="label">{f.label}</div>
                <div className="value clamp-2" style={{ fontSize: 18 }}>
                  {f.value}
                </div>
                {f.detail && <div className="sub">{f.detail}</div>}
              </div>
            ))}
          </div>
        </section>
      )}

      {stats.totalSpend > 0 && (
        <section className="card">
          <h2 style={{ marginBottom: 10 }}>Money</h2>
          <div className="tiles two" style={{ marginTop: 0 }}>
            <Tile label="Spent (where logged)" value={money(stats.totalSpend)} />
            <Tile label="Average pint" value={stats.pricedPints > 0 ? money(stats.totalSpend / stats.pricedPints) : '–'} sub="price per 568 ml" />
          </div>
        </section>
      )}
    </div>
  );
}

function rowOf(label: string, series: SeriesDef[], values: Record<string, number>, format?: (n: number) => string): Array<string | number> {
  const vals = series.map((s) => values[s.key] ?? 0);
  const total = vals.reduce((a, b) => a + b, 0);
  return format ? [label, ...vals.map(format), format(total)] : [label, ...vals, total];
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}
