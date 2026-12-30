import { useMemo, useState } from 'react';
import { ChartCard, type SeriesDef } from '../components/charts';
import { Empty, Topbar } from '../components/common';
import { MapView } from '../components/MapView';
import { dayKeyLabel, int, pints } from '../lib/format';
import { useStats } from '../lib/hooks';
import { mapData, type MapData, type MapPlace } from '../lib/map';
import { back } from '../lib/router';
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

  return (
    <>
      <Topbar title="Map" back={() => back('/stats')} />
      {s && (
        <div className="segmented" role="group" aria-label="Which logs" style={{ marginBottom: 10 }}>
          <button aria-pressed={season === 'challenge'} onClick={() => setSeason('challenge')}>
            The challenge
          </button>
          <button aria-pressed={season === 'practice'} onClick={() => setSeason('practice')}>
            Practice run
          </button>
        </div>
      )}
      {view.profiles.length > 1 && (
        <div className="chips" role="group" aria-label="Whose pints" style={{ marginBottom: 14 }}>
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
    </>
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

  return (
    <div className="stack" style={{ gap: 14 }}>
      {/* the picture brings its own legend: what its colours mean depends on the design */}
      <ChartCard title="Where the pints were" sub={`${int(data.places.length)} places, by pints’ worth`} table={{ head, rows }}>
        <MapView data={data} profiles={profiles} who={who} />
      </ChartCard>
      {left && (
        <p className="small muted" style={{ margin: '0 4px' }}>
          Showing {pints(data.mapped)} of {pints(data.total)} pints’ worth. Not shown: {left}.
        </p>
      )}
    </div>
  );
}
