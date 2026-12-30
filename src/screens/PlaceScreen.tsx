import { useState } from 'react';
import { Banner, Empty, Sheet, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { LogCard } from '../components/LogCard';
import { KIND_LABEL } from '../components/PlacePicker';
import { dec1, int, pints } from '../lib/format';
import { useNow, useStats } from '../lib/hooks';
import { back } from '../lib/router';
import { getState, toast } from '../lib/store';
import { errorText, updateVenue } from '../lib/sync';

export function PlaceScreen({ id }: { id: string }) {
  const { view, stats } = useStats();
  const now = useNow();
  const [renaming, setRenaming] = useState(false);
  const [shown, setShown] = useState(20);
  const venue = view.venues[id];
  const logs = view.logs.filter((l) => l.venue_id === id);
  const stat = stats?.venues.find((v) => v.venue.id === id);

  if (!venue) {
    return (
      <>
        <Topbar title="Place" back={() => back('/stats')} />
        <div className="card">
          <Empty icon="pin" title="That place isn’t on this phone" />
        </div>
      </>
    );
  }

  const synced = !!getState().data.venues[id];
  const canRename = synced && (venue.kind !== 'home' || venue.created_by === view.me);
  const mapUrl = venue.lat != null && venue.lng != null ? `https://www.openstreetmap.org/?mlat=${venue.lat}&mlon=${venue.lng}#map=18/${venue.lat}/${venue.lng}` : null;

  return (
    <>
      <Topbar title={venue.name} back={() => back('/stats')} />
      <div className="stack" style={{ gap: 14 }}>
        <section className="card">
          <div className="muted">{[KIND_LABEL[venue.kind], venue.address].filter(Boolean).join(' · ')}</div>
          {stat && (
            <div className="tiles">
              <Tile label="Pints’ worth" value={pints(stat.pints)} />
              <Tile label="New beers" value={int(stat.uniques)} />
              <Tile label="Avg rating" value={dec1(stat.avgRating)} />
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 14 }}>
            {canRename && (
              <button className="btn small" onClick={() => setRenaming(true)}>
                <Icon name="edit" size={18} /> Rename
              </button>
            )}
            {mapUrl && (
              <a className="btn small" href={mapUrl} target="_blank" rel="noreferrer noopener">
                <Icon name="pin" size={18} /> Map
              </a>
            )}
          </div>
        </section>

        <div className="section-title" style={{ margin: '4px 2px 0' }}>
          <h2>Logged here</h2>
          <span className="small muted">{int(logs.length)} in total</span>
        </div>
        {logs.length === 0 ? (
          <div className="card">
            <Empty title="Nothing logged here" />
          </div>
        ) : (
          <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
            {logs.slice(0, shown).map((l) => (
              <LogCard key={l.id} log={l} view={view} stats={stats} now={now} />
            ))}
            {logs.length > shown && (
              <button className="btn ghost block" onClick={() => setShown(shown + 50)}>
                Show more
              </button>
            )}
          </div>
        )}
      </div>
      {renaming && <Rename id={id} current={venue.name} onClose={() => setRenaming(false)} />}
    </>
  );
}

function Rename({ id, current, onClose }: { id: string; current: string; onClose: () => void }) {
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Rename place" onClose={onClose}>
      <div className="stack">
        <input className="input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        {error && <Banner kind="bad">{error}</Banner>}
        <button
          className="btn primary block"
          disabled={busy || !name.trim()}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await updateVenue({ id, name: name.trim() });
              toast('Renamed', 'good');
              onClose();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </Sheet>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
    </div>
  );
}
