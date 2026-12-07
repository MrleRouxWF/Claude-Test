import { useMemo, useState } from 'react';
import { StyleSelect } from '../components/BeerPicker';
import { Avatar, Banner, Confirm, Empty, Lightbox, Sheet, Thumb, Topbar, useSignedUrl } from '../components/common';
import { Icon } from '../components/Icon';
import { summarise } from '../lib/catalogue';
import { beerLine, dec1, longDate, measureName, money, timeAgo } from '../lib/format';
import { searchBeers } from '../lib/fuzzy';
import { parseAbv } from '../lib/parse';
import { useNow, useStats } from '../lib/hooks';
import { back, replace } from '../lib/router';
import { INELIGIBLE_TEXT } from '../lib/stats';
import { getState, liveBeer, toast } from '../lib/store';
import { errorText, mergeBeers, updateBeer } from '../lib/sync';
import type { Beer } from '../lib/types';

export function BeerScreen({ id }: { id: string }) {
  const { view, stats } = useStats();
  const now = useNow();
  const beer = liveBeer(view.beers, id);
  const summary = useMemo(() => (beer ? summarise(view).get(beer.id) : undefined), [view, beer]);
  const [lightbox, setLightbox] = useState(false);
  const [editing, setEditing] = useState(false);
  const [merging, setMerging] = useState(false);
  const photoLog = summary?.photoLog ?? null;
  const photoUrl = useSignedUrl(photoLog && !photoLog.local_thumb ? photoLog.photo_path : null);

  if (!beer) {
    return (
      <>
        <Topbar title="Beer" back={() => back('/beers')} />
        <div className="card">
          <Empty title="That beer isn’t on this phone" />
        </div>
      </>
    );
  }

  const synced = !!getState().data.beers[beer.id];
  const first = stats?.firstFind.get(beer.id);
  const n = first ? stats!.uniqueNumber.get(first.log.id) : undefined;
  const seasonLogs = stats?.enriched.filter((e) => e.beer.id === beer.id) ?? [];
  const reasons = [...new Set(seasonLogs.map((e) => e.reason).filter((r): r is NonNullable<typeof r> => !!r))];
  const finder = first ? view.profile[first.log.user_id] : undefined;
  const finderVenue = first?.log.venue_id ? view.venues[first.log.venue_id] : undefined;
  const photoSrc = photoLog?.local_thumb ?? photoUrl;

  return (
    <>
      <Topbar title={beer.name} back={() => back('/beers')} />
      <div className="stack" style={{ gap: 14 }}>
        {photoSrc && (
          <button style={{ padding: 0, border: 'none', background: 'none' }} onClick={() => setLightbox(true)} aria-label="Open photo">
            <img className="hero-photo" src={photoSrc} alt={beer.name} />
          </button>
        )}

        <section className="card">
          <div className="spread" style={{ alignItems: 'flex-start' }}>
            <div style={{ minWidth: 0 }}>
              <h2 style={{ fontSize: 20 }}>{beer.name}</h2>
              <div className="muted">{beerLine(beer.brewery, beer.style, beer.abv)}</div>
            </div>
            {summary?.score != null && (
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 32, fontWeight: 700, lineHeight: 1 }}>{dec1(summary.score)}</div>
                <div className="tiny muted">out of 10</div>
              </div>
            )}
          </div>
          <div style={{ marginTop: 12 }}>
            {first && n != null ? (
              <Banner kind="good" icon="star">
                {stats?.season === 'practice' ? `Practice beer #${n}` : `Group beer #${n}`}: first had by {finder?.display_name ?? 'someone'}
                {finderVenue ? ` at ${finderVenue.name}` : ''}, {longDate(first.log.drunk_at, view.settings?.timezone)}.
              </Banner>
            ) : seasonLogs.length > 0 ? (
              <Banner kind="warn">
                Not counted yet: {reasons.map((r) => INELIGIBLE_TEXT[r]).join(', ') || 'see the rules'}. Edit a log to fix it.
              </Banner>
            ) : null}
          </div>
          {summary && Object.keys(summary.byPerson).length > 0 && (
            <div className="stack" style={{ gap: 8, marginTop: 12 }}>
              {view.profiles
                .filter((p) => summary.byPerson[p.id] != null)
                .map((p) => (
                  <div key={p.id} className="spread">
                    <span className="row" style={{ gap: 8 }}>
                      <Avatar profile={p} size="sm" />
                      {p.display_name}
                    </span>
                    <span className="score">{dec1(summary.byPerson[p.id])}</span>
                  </div>
                ))}
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 14 }}>
            <button className="btn small" disabled={!synced} onClick={() => setEditing(true)}>
              <Icon name="edit" size={18} /> Edit details
            </button>
            <button className="btn small" disabled={!synced} onClick={() => setMerging(true)}>
              <Icon name="merge" size={18} /> It’s a duplicate
            </button>
          </div>
          {!synced && <div className="small muted" style={{ marginTop: 8 }}>You can edit this beer once its log has uploaded.</div>}
        </section>

        <div className="section-title" style={{ margin: '4px 2px 0' }}>
          <h2>Logs</h2>
        </div>
        <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
          {summary?.logs.map((l) => {
            const venue = l.venue_id ? view.venues[l.venue_id] : undefined;
            const mine = l.user_id === view.me;
            return (
              <div key={l.id} className="item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
                <Thumb path={l.thumb_path ?? l.photo_path} local={l.local_thumb} size={48} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <Avatar profile={view.profile[l.user_id]} size="sm" />
                    <strong className="ellipsis">{view.profile[l.user_id]?.display_name ?? 'Someone'}</strong>
                    {stats?.uniqueNumber.has(l.id) && <span className="badge new">#{stats.uniqueNumber.get(l.id)}</span>}
                    {l.pending && <span className={`badge ${l.failed ? 'failed' : 'pending'}`}>{l.failed ? 'Not sent' : 'Waiting'}</span>}
                  </span>
                  <span className="small muted" style={{ display: 'block' }}>
                    {[venue?.name, measureName(l.volume_ml, l.serve), l.price_pence != null ? money(l.price_pence) : null, timeAgo(l.drunk_at, now)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  {l.note && (
                    <span className="small" style={{ display: 'block', marginTop: 4 }}>
                      “{l.note}”
                    </span>
                  )}
                </span>
                <span style={{ textAlign: 'right' }}>
                  <span className="score" style={{ display: 'block', fontSize: 20 }}>
                    {l.rating}
                  </span>
                  {mine && (
                    <a className="btn small ghost" href={`#/edit/${l.id}`} style={{ paddingRight: 0 }}>
                      Edit
                    </a>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {lightbox && photoLog && <Lightbox path={photoLog.photo_path} local={photoLog.local_thumb} onClose={() => setLightbox(false)} />}
      {editing && <EditBeer beer={beer} onClose={() => setEditing(false)} />}
      {merging && <MergeBeer beer={beer} beers={Object.values(getState().data.beers)} onClose={() => setMerging(false)} />}
    </>
  );
}

function EditBeer({ beer, onClose }: { beer: Beer; onClose: () => void }) {
  const [name, setName] = useState(beer.name);
  const [brewery, setBrewery] = useState(beer.brewery);
  const [style, setStyle] = useState(beer.style ?? '');
  const [abvText, setAbvText] = useState(beer.abv == null ? '' : String(beer.abv));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abv = parseAbv(abvText);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateBeer({ id: beer.id, name: name.trim(), brewery: brewery.trim(), style: style || null, abv: abv ?? null });
      toast('Beer updated', 'good');
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Edit beer" onClose={onClose}>
      <div className="stack">
        <div className="small muted">Changes show for everyone. Fix typos here; if it’s really another beer, use “It’s a duplicate”.</div>
        <label className="field">
          Beer name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Brewery
          <input className="input" value={brewery} onChange={(e) => setBrewery(e.target.value)} />
        </label>
        <div className="row">
          <div className="grow">
            <StyleSelect value={style} onChange={setStyle} />
          </div>
          <input className="input" style={{ width: 96 }} inputMode="decimal" placeholder="ABV %" aria-label="ABV %" value={abvText} onChange={(e) => setAbvText(e.target.value)} />
        </div>
        {error && <Banner kind="bad">{error}</Banner>}
        <button className="btn primary block" disabled={busy || !name.trim() || !brewery.trim() || Number.isNaN(abv)} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Sheet>
  );
}

function MergeBeer({ beer, beers, onClose }: { beer: Beer; beers: Beer[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Beer | null>(null);
  const hits = useMemo(() => searchBeers(beers.filter((b) => b.id !== beer.id), query, 8), [beers, beer.id, query]);

  if (target) {
    return (
      <Confirm
        title="Merge these beers?"
        text={
          <>
            <strong>{beer.name}</strong> ({beer.brewery}) becomes <strong>{target.name}</strong> ({target.brewery}). Every log of it moves
            across and it disappears from the list. If both were counted, the group total drops by one. This can’t be undone from the app.
          </>
        }
        confirm="Merge"
        danger
        onConfirm={async () => {
          try {
            await mergeBeers(beer.id, target.id);
            toast('Merged', 'good');
            replace(`/beer/${target.id}`);
          } catch (e) {
            toast(errorText(e), 'bad', 6000);
            onClose();
          }
        }}
        onClose={() => setTarget(null)}
      />
    );
  }

  return (
    <Sheet title="Which beer is it really?" onClose={onClose}>
      <div className="stack">
        <div className="small muted">
          Find the beer that <strong>{beer.name}</strong> is a duplicate of. Its logs will move to that one.
        </div>
        <input className="input" type="search" autoFocus placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="list">
          {hits.map((h) => (
            <button key={h.beer.id} className="item" onClick={() => setTarget(h.beer)}>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                  {h.beer.name}
                </span>
                <span className="small muted ellipsis" style={{ display: 'block' }}>
                  {beerLine(h.beer.brewery, h.beer.style, h.beer.abv)}
                </span>
              </span>
              <Icon name="chevronRight" />
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  );
}
