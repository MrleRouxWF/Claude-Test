import { useMemo, useState } from 'react';
import { Avatar, Empty, Thumb, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { summarise, type BeerSummary } from '../lib/catalogue';
import { beerLine, dec1, int } from '../lib/format';
import { searchBeers } from '../lib/fuzzy';
import { useLocal, useStats } from '../lib/hooks';

type Filter = 'all' | 'counted' | 'uncounted' | 'mine';
type Sort = 'recent' | 'score' | 'az' | 'most';

export function BeersScreen() {
  const { view, stats } = useStats();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useLocal<Filter>('beers-filter', 'all');
  const [sort, setSort] = useLocal<Sort>('beers-sort', 'recent');
  const [shown, setShown] = useState(60);

  const all = useMemo(() => summarise(view), [view]);
  const list = useMemo(() => {
    let items: BeerSummary[] = [...all.values()];
    if (query.trim()) {
      const ids = new Set(searchBeers(items.map((s) => s.beer), query, 200).map((h) => h.beer.id));
      items = items.filter((s) => ids.has(s.beer.id));
    }
    const inSeason = new Set(stats?.enriched.map((e) => e.beer.id));
    if (filter === 'counted') items = items.filter((s) => stats?.firstFind.has(s.beer.id));
    if (filter === 'uncounted') items = items.filter((s) => inSeason.has(s.beer.id) && !stats?.firstFind.has(s.beer.id));
    if (filter === 'mine') items = items.filter((s) => view.me && s.people.has(view.me));
    const by: Record<Sort, (a: BeerSummary, b: BeerSummary) => number> = {
      recent: (a, b) => b.last.localeCompare(a.last),
      score: (a, b) => (b.score ?? 0) - (a.score ?? 0) || b.logs.length - a.logs.length,
      az: (a, b) => a.beer.name.localeCompare(b.beer.name),
      most: (a, b) => b.logs.length - a.logs.length || b.last.localeCompare(a.last),
    };
    return items.sort(by[sort]);
  }, [all, query, filter, sort, stats, view.me]);

  return (
    <>
      <Topbar title="Beers">
        <span className="muted small">{int(all.size)} logged</span>
        <a className="btn small" href="#/lists">
          <Icon name="list" size={18} /> Lists
        </a>
      </Topbar>
      <input
        className="input"
        type="search"
        placeholder="Search beers or brewery…"
        aria-label="Search beers"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="chips" style={{ margin: '10px 0' }} role="group" aria-label="Show">
        {(
          [
            ['all', 'All'],
            ['counted', 'Counted'],
            ['uncounted', 'Not counted'],
            ['mine', 'Mine'],
          ] as Array<[Filter, string]>
        ).map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
        <select className="chip" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          <option value="recent">Newest</option>
          <option value="score">Best rated</option>
          <option value="most">Most drunk</option>
          <option value="az">A–Z</option>
        </select>
      </div>
      {filter === 'uncounted' && list.length > 0 && (
        <p className="small muted" style={{ margin: '0 2px 10px' }}>
          Logged this season but not counting, usually for want of a photo. Open one and edit your log to fix it.
        </p>
      )}
      {list.length === 0 ? (
        <div className="card">
          <Empty title={query ? 'No beers match' : 'No beers here yet'} />
        </div>
      ) : (
        <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
          {list.slice(0, shown).map((s) => {
            const n = stats?.firstFind.has(s.beer.id) ? stats.uniqueNumber.get(stats.firstFind.get(s.beer.id)!.log.id) : undefined;
            return (
              <a key={s.beer.id} className="item" href={`#/beer/${s.beer.id}`}>
                <Thumb path={s.photoLog?.thumb_path ?? s.photoLog?.photo_path ?? null} local={s.photoLog?.local_thumb} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <span className="ellipsis" style={{ fontWeight: 700 }}>
                      {s.beer.name}
                    </span>
                    {n != null && <span className="badge new">{stats?.season === 'practice' ? `P${n}` : `#${n}`}</span>}
                  </span>
                  <span className="small muted ellipsis" style={{ display: 'block' }}>
                    {beerLine(s.beer.brewery, s.beer.style, s.beer.abv)}
                  </span>
                  <span className="row" style={{ gap: 3, marginTop: 3 }}>
                    {view.profiles
                      .filter((p) => s.people.has(p.id))
                      .map((p) => (
                        <Avatar key={p.id} profile={p} size="sm" />
                      ))}
                    {s.logs.length > 1 && <span className="tiny muted">&nbsp;×{s.logs.length}</span>}
                  </span>
                </span>
                <span className="score" style={{ fontSize: 18 }} aria-label="Score">
                  {s.score == null ? '' : dec1(s.score)}
                </span>
              </a>
            );
          })}
          {list.length > shown && (
            <button className="btn ghost block" onClick={() => setShown(shown + 100)}>
              Show more
            </button>
          )}
        </div>
      )}
    </>
  );
}
