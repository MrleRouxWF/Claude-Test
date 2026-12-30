import { useMemo, useState } from 'react';
import { DataTable, type SeriesDef } from '../components/charts';
import { Empty, Topbar } from '../components/common';
import { MapView } from '../components/MapView';
import { dayKeyLabel, int, pints, plural } from '../lib/format';
import { useStats } from '../lib/hooks';
import { mapData, type MapData, type MapPlace } from '../lib/map';
import { currentSeason, type Season } from '../lib/stats';
import { useApp } from '../lib/store';
import type { Profile } from '../lib/types';

/** A place's colour: the person picked, else whoever has had the most pints there (group grey when two tie). */
export function placeColour(p: MapPlace, who: string | null, profiles: Profile[]): string {
  const id = who ?? p.top;
  const slot = profiles.find((x) => x.id === id)?.colour_slot;
  return slot ? `var(--series-${slot})` : 'var(--group)';
}

/** The legend for placeColour: the people who are someone's regular, and “Tied” if any place is. */
export function regularsLegend(data: MapData, profiles: Profile[], who: string | null): SeriesDef[] {
  if (who) return [];
  return [
    ...profiles.filter((p) => data.places.some((x) => x.top === p.id)).map((p) => ({ key: p.id, label: p.display_name, color: `var(--series-${p.colour_slot})` })),
    ...(data.places.some((x) => !x.top) ? [{ key: 'tied', label: 'Tied', color: 'var(--group)' }] : []),
  ];
}

export function MapScreen() {
  const s = useApp((st) => st.data.settings);
  const [season, setSeason] = useState<Season>(() => (s ? currentSeason(s) : 'practice'));
  const [who, setWho] = useState<string | null>(null);
  const { view, stats } = useStats(season);
  const data = useMemo(() => (stats ? mapData(stats, view.venues, who) : null), [stats, view.venues, who]);

  // a tab of its own, filling the screen: one finger moves the map, and nothing else scrolls
  return (
    <div className="map-page">
      <Topbar title="Map">
        {s && (
          <div className="segmented compact" role="group" aria-label="Which logs">
            <button aria-pressed={season === 'challenge'} onClick={() => setSeason('challenge')}>
              The challenge
            </button>
            <button aria-pressed={season === 'practice'} onClick={() => setSeason('practice')}>
              Practice run
            </button>
          </div>
        )}
      </Topbar>
      {view.profiles.length > 1 && (
        <div className="chips scroll" role="group" aria-label="Whose pints">
          <button className="chip" aria-pressed={who === null} onClick={() => setWho(null)}>
            Everyone
          </button>
          {view.profiles.map((p) => (
            <button key={p.id} className="chip" aria-pressed={who === p.id} onClick={() => setWho(p.id)}>
              <span className="swatch" style={{ ['--c' as string]: `var(--series-${p.colour_slot})`, marginRight: 6 }} />
              {p.display_name}
            </button>
          ))}
        </div>
      )}
      {!data || !s ? (
        <div className="card">
          <Empty icon="pin" title="No data yet" />
        </div>
      ) : data.total === 0 ? (
        <div className="card">
          <Empty icon="pin" title={season === 'challenge' ? 'The challenge hasn’t started yet' : 'No practice logs'}>
            {season === 'challenge' ? `Counting starts ${dayKeyLabel(s.starts_at.slice(0, 10))}.` : 'Logs from before the start show here.'}
          </Empty>
        </div>
      ) : !data.places.length ? (
        <div className="card">
          <Empty icon="pin" title="No places on the map yet">
            A beer logged at a place the map found shows up here. Home never does.
          </Empty>
        </div>
      ) : (
        <MapBody data={data} profiles={view.profiles} who={who} />
      )}
    </div>
  );
}

function MapBody({ data, profiles, who }: { data: MapData; profiles: Profile[]; who: string | null }) {
  const nameOf = (id: string | null) => (id ? (profiles.find((p) => p.id === id)?.display_name ?? 'Someone') : 'Tied');
  const areaOf = new Map(data.areas.flatMap((a) => a.places.map((p) => [p.venue.id, a.name] as const)));
  const head = ['Place', 'Area', 'Pints', 'New beers', 'Visits', ...(who ? [] : ['Most pints'])];
  const rows = data.places.map((p) => [
    p.venue.name,
    areaOf.get(p.venue.id) ?? '',
    pints(p.pints),
    p.newBeers,
    p.visits,
    ...(who ? [] : [nameOf(p.top)]),
  ]);
  const left = [data.home > 0 ? `${pints(data.home)} at Home` : '', data.unplaced > 0 ? `${pints(data.unplaced)} with no place on the map` : '']
    .filter(Boolean)
    .join(', ');

  const [asTable, setAsTable] = useState(false);
  const toggle = (
    <button className="table-toggle" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
      {asTable ? 'Show map' : 'Show table'}
    </button>
  );

  return (
    <div className="map-body">
      {asTable ? (
        <section className="card chart-card">
          <div className="chart-head">
            <div style={{ minWidth: 0 }}>
              <h2>Where the pints were</h2>
              <div className="chart-sub">{int(data.places.length)} places, by pints’ worth</div>
            </div>
            {toggle}
          </div>
          <DataTable head={head} rows={rows} />
        </section>
      ) : (
        // the picture brings its own legend: what its colours mean depends on the view
        <MapView data={data} profiles={profiles} who={who} extra={toggle} />
      )}
      <p className="small muted map-note">
        {plural(data.places.length, 'place')}.{' '}
        {left ? `Showing ${pints(data.mapped)} of ${pints(data.total)} pints’ worth. Not shown: ${left}.` : `${pints(data.total)} pints’ worth.`}
      </p>
    </div>
  );
}
