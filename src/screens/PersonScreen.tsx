import { useState } from 'react';
import { BarList, ChartCard, Columns, type ColumnDatum } from '../components/charts';
import { Avatar, Empty, Topbar } from '../components/common';
import { LogCard } from '../components/LogCard';
import { dec1, int, pints } from '../lib/format';
import { useNow, useStats } from '../lib/hooks';
import { back } from '../lib/router';

export function PersonScreen({ id }: { id: string }) {
  const { view, stats } = useStats();
  const now = useNow();
  const [shown, setShown] = useState(20);
  const profile = view.profile[id];
  const person = stats?.people.find((p) => p.profile.id === id);
  const logs = view.logs.filter((l) => l.user_id === id);

  if (!profile) {
    return (
      <>
        <Topbar title="Person" back={() => back('/')} />
        <div className="card">
          <Empty icon="user" title="Nobody by that name here" />
        </div>
      </>
    );
  }

  const color = `var(--series-${profile.colour_slot})`;
  const ratings: ColumnDatum[] = (person?.ratingHist ?? []).map((n, i) => ({ key: String(i + 1), label: `Rated ${i + 1}`, values: { n } }));
  const mine = stats?.beerScores.filter((b) => b.byPerson[id] != null).sort((a, b) => b.byPerson[id] - a.byPerson[id]).slice(0, 8) ?? [];

  return (
    <>
      <Topbar title={profile.display_name} back={() => back('/')}>
        <Avatar profile={profile} size="lg" />
      </Topbar>
      <div className="stack" style={{ gap: 14 }}>
        {person && (
          <section className="card">
            <div className="tiles" style={{ marginTop: 0 }}>
              <Tile label="Finds" value={int(person.firstFinds)} />
              <Tile label="Different" value={int(person.uniques)} />
              <Tile label="Pints’ worth" value={pints(person.pints)} />
              <Tile label="Only them" value={int(person.exclusives)} />
              <Tile label="Avg rating" value={person.avgRating == null ? '–' : dec1(person.avgRating)} />
              <Tile label="Best streak" value={int(person.bestStreak)} sub="days with something new" />
            </div>
            {person.favouriteFamily && (
              <p className="small muted" style={{ margin: '10px 0 0' }}>
                Favourite style family: {person.favouriteFamily}
              </p>
            )}
          </section>
        )}

        {person && person.drinks > 0 && (
          <ChartCard title="Their ratings" sub="How often they gave each score" table={{ head: ['Score', 'Times'], rows: ratings.map((r) => [r.key, r.values.n]) }}>
            <Columns data={ratings} series={[{ key: 'n', label: profile.display_name, color }]} unit="times" xTick={(i) => String(i + 1)} />
          </ChartCard>
        )}

        {mine.length > 0 && (
          <ChartCard title="Their favourites" table={{ head: ['Beer', 'Their rating'], rows: mine.map((b) => [b.beer.name, dec1(b.byPerson[id])]) }}>
            <BarList
              max={10}
              color={color}
              items={mine.map((b) => ({ key: b.beer.id, label: b.beer.name, sub: b.beer.brewery, value: b.byPerson[id], display: dec1(b.byPerson[id]), href: `#/beer/${b.beer.id}` }))}
            />
          </ChartCard>
        )}

        <div className="section-title" style={{ margin: '4px 2px 0' }}>
          <h2>Their logs</h2>
          <span className="small muted">{int(logs.length)} in total</span>
        </div>
        {logs.length === 0 ? (
          <div className="card">
            <Empty title="Nothing logged yet" />
          </div>
        ) : (
          <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
            {logs.slice(0, shown).map((l) => (
              <LogCard key={l.id} log={l} view={view} stats={stats} now={now} showPerson={false} />
            ))}
            {logs.length > shown && (
              <button className="btn ghost block" onClick={() => setShown(shown + 50)}>
                Show more
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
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
