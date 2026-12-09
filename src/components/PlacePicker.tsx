import { useMemo, useState } from 'react';
import { normText } from '../lib/normalize';
import type { Venue, VenueKind, VenueRef } from '../lib/types';
import { uuid } from '../lib/uuid';
import { distanceText, type Candidate, type OsmPlace, type Position } from '../lib/venues';
import { Banner, Sheet } from './common';
import { Icon } from './Icon';

export type PlaceChoice =
  | { kind: 'none' }
  | { kind: 'home' }
  | { kind: 'venue'; venue: Venue }
  | { kind: 'osm'; place: OsmPlace }
  | { kind: 'custom'; id: string; name: string; venueKind: VenueKind };

export type LocState = 'finding' | 'ok' | 'denied' | 'error' | 'off';
export type OsmState = 'idle' | 'loading' | 'ok' | 'error';

export const KIND_LABEL: Record<VenueKind, string> = {
  pub: 'Pub',
  bar: 'Bar',
  brewery: 'Brewery / taproom',
  restaurant: 'Restaurant',
  club: 'Club',
  shop: 'Shop',
  hotel: 'Hotel',
  home: 'Home',
  other: 'Other',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function placeName(p: PlaceChoice): string {
  switch (p.kind) {
    case 'none':
      return 'No place';
    case 'home':
      return 'Home';
    case 'venue':
      return p.venue.name;
    case 'osm':
      return p.place.name;
    case 'custom':
      return p.name;
  }
}

export function candidateChoice(c: Candidate): PlaceChoice {
  if (c.venue) return c.venue.kind === 'home' ? { kind: 'home' } : { kind: 'venue', venue: c.venue };
  return { kind: 'osm', place: c.osm! };
}

export function sameChoice(a: PlaceChoice, b: PlaceChoice): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'venue' && b.kind === 'venue') return a.venue.id === b.venue.id;
  if (a.kind === 'osm' && b.kind === 'osm') return a.place.osm_type === b.place.osm_type && a.place.osm_id === b.place.osm_id;
  if (a.kind === 'custom' && b.kind === 'custom') return a.id === b.id;
  return true;
}

/**
 * Whether logging a beer here shares what the map found around the phone with
 * the group (migration 0003). Never from Home or with no place: places around
 * someone's home aren't shared.
 */
export function sharesPlaces(p: PlaceChoice): boolean {
  return p.kind === 'osm' || p.kind === 'custom' || (p.kind === 'venue' && p.venue.kind !== 'home');
}

/** What log_beer is sent. Details travel with ids so a place made offline still resolves. */
export function venueRef(p: PlaceChoice, pos: Position | null): VenueRef {
  switch (p.kind) {
    case 'none':
      return null;
    case 'home':
      return { home: true };
    case 'venue': {
      const v = p.venue;
      if (v.kind === 'home') return { home: true };
      return {
        ...(UUID_RE.test(v.id) ? { id: v.id } : {}),
        ...(v.osm_type && v.osm_id != null ? { osm_type: v.osm_type, osm_id: v.osm_id } : {}),
        name: v.name,
        kind: v.kind,
        lat: v.lat,
        lng: v.lng,
        address: v.address,
      };
    }
    case 'osm':
      return {
        osm_type: p.place.osm_type,
        osm_id: p.place.osm_id,
        name: p.place.name,
        kind: p.place.kind,
        lat: p.place.lat,
        lng: p.place.lng,
        address: p.place.address,
      };
    case 'custom':
      return { id: p.id, name: p.name, kind: p.venueKind, lat: pos?.lat ?? null, lng: pos?.lng ?? null };
  }
}

interface RowProps {
  choice: PlaceChoice;
  auto: boolean;
  distance: number | null;
  loc: LocState;
  osm: OsmState;
  /** how many candidate places are nearby (shown when none was picked) */
  nearby?: number;
  onOpen: () => void;
}

/** The one-line summary on the log screen. */
export function PlaceRow({ choice, auto, distance, loc, osm, nearby, onOpen }: RowProps) {
  let sub: string;
  if (choice.kind !== 'none') {
    sub = [auto ? 'Picked from your location' : null, distance != null ? distanceText(distance) : null].filter(Boolean).join(' · ');
  } else if (loc === 'finding' || osm === 'loading') sub = 'Finding where you are…';
  else if (loc === 'denied') sub = 'Location is off: pick the place yourself';
  else if (loc === 'error') sub = 'Couldn’t get your location';
  else if (osm === 'error') sub = 'Nearby places didn’t load: tap to pick';
  else if (nearby && nearby > 1) sub = 'A few places are this close: tap to pick yours';
  else sub = 'Tap to choose';
  return (
    <button className="picked" style={{ width: '100%', border: 'none', textAlign: 'left', cursor: 'pointer' }} onClick={onOpen}>
      <Icon name={choice.kind === 'home' ? 'home' : 'pin'} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="ellipsis" style={{ display: 'block', fontWeight: 700 }}>
          {placeName(choice)}
        </span>
        <span className="small muted ellipsis" style={{ display: 'block' }}>
          {sub || ' '}
        </span>
      </span>
      <span className="btn small">Change</span>
    </button>
  );
}

interface SheetProps {
  value: PlaceChoice;
  candidates: Candidate[];
  venues: Venue[];
  loc: LocState;
  osm: OsmState;
  /** why the map lookup failed, one reason per service */
  osmWhy?: string | null;
  /** the lookup failed, and the list has places found near here before (by this phone or the group) */
  remembered?: boolean;
  onRetry: () => void;
  onPick: (p: PlaceChoice) => void;
  onClose: () => void;
}

export function PlaceSheet({ value, candidates, venues, loc, osm, osmWhy, remembered, onRetry, onPick, onClose }: SheetProps) {
  const [custom, setCustom] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<VenueKind>('pub');
  const [search, setSearch] = useState('');

  const saved = useMemo(() => {
    const q = normText(search);
    const list = venues.filter((v) => v.kind !== 'home');
    return (q ? list.filter((v) => normText(v.name).includes(q)) : []).slice(0, 8);
  }, [venues, search]);

  const pick = (p: PlaceChoice) => {
    onPick(p);
    onClose();
  };

  return (
    <Sheet title="Where are you?" onClose={onClose}>
      <div className="stack">
        {(loc === 'finding' || osm === 'loading') && (
          <Banner kind="info" icon="pin">
            Finding nearby pubs…
          </Banner>
        )}
        {loc === 'denied' && (
          <Banner kind="warn">Location is switched off for this app, so places can’t be found automatically. Pick one below.</Banner>
        )}
        {osm === 'error' && (
          <Banner kind="warn">
            <div>
              Couldn’t load nearby places: no signal, or the free map services are busy.{' '}
              {remembered
                ? 'Showing places found here before, and places your group has used.'
                : 'Places your group has used still show.'}
            </div>
            {osmWhy && (
              <div className="small" style={{ marginTop: 6, overflowWrap: 'anywhere' }}>
                {osmWhy}
              </div>
            )}
            <button className="btn small" style={{ marginTop: 8 }} onClick={onRetry}>
              Try again
            </button>
          </Banner>
        )}

        {candidates.length > 0 && (
          <div className="list">
            {candidates.map((c) => {
              const choice = candidateChoice(c);
              const on = sameChoice(choice, value);
              return (
                <button key={c.key} className="item" onClick={() => pick(choice)} aria-pressed={on}>
                  <Icon name="pin" />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                      {c.name}
                    </span>
                    <span className="small muted ellipsis" style={{ display: 'block' }}>
                      {[
                        KIND_LABEL[c.kind],
                        distanceText(c.distance),
                        c.isCurrent ? 'where you last logged' : c.usedCount ? `used ${c.usedCount}×` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  {on && <Icon name="check" />}
                </button>
              );
            })}
          </div>
        )}

        <div className="list">
          <button className="item" onClick={() => pick({ kind: 'home' })} aria-pressed={value.kind === 'home'}>
            <Icon name="home" />
            <span className="grow">
              <span style={{ display: 'block', fontWeight: 600 }}>Home</span>
              <span className="small muted">Your home’s location is never saved</span>
            </span>
            {value.kind === 'home' && <Icon name="check" />}
          </button>
          <button className="item" onClick={() => pick({ kind: 'none' })} aria-pressed={value.kind === 'none'}>
            <Icon name="x" />
            <span className="grow" style={{ fontWeight: 600 }}>
              No place
            </span>
            {value.kind === 'none' && <Icon name="check" />}
          </button>
        </div>

        <label className="field">
          Search places the group has used
          <input className="input" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. The Crown" />
        </label>
        {saved.length > 0 && (
          <div className="list">
            {saved.map((v) => (
              <button key={v.id} className="item" onClick={() => pick({ kind: 'venue', venue: v })}>
                <Icon name="pin" />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                    {v.name}
                  </span>
                  <span className="small muted ellipsis" style={{ display: 'block' }}>
                    {[KIND_LABEL[v.kind], v.address].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {!custom ? (
          <button className="btn block" onClick={() => setCustom(true)}>
            <Icon name="plus" size={18} /> Somewhere not listed
          </button>
        ) : (
          <div className="card stack" style={{ boxShadow: 'none' }}>
            <label className="field">
              Name of the place
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="words" maxLength={120} />
            </label>
            <div className="chips" role="group" aria-label="Kind of place">
              {(['pub', 'bar', 'brewery', 'restaurant', 'club', 'shop', 'other'] as VenueKind[]).map((k) => (
                <button key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
            <div className="small muted">It’s saved at your current location so it shows up next time you’re there.</div>
            <button
              className="btn primary block"
              disabled={!name.trim()}
              onClick={() => pick({ kind: 'custom', id: uuid(), name: name.trim(), venueKind: kind })}
            >
              Use this place
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
