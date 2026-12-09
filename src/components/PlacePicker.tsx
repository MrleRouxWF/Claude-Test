import { useEffect, useMemo, useRef, useState } from 'react';
import { normText } from '../lib/normalize';
import { PlaceSearchError, type PlaceSearchResult } from '../lib/placeSearch';
import type { Venue, VenueKind, VenueRef } from '../lib/types';
import { uuid } from '../lib/uuid';
import { asPostcode, distanceText, phoneIsAt, type Candidate, type OsmPlace, type Position } from '../lib/venues';
import { Banner, Sheet } from './common';
import { Icon } from './Icon';

export type PlaceChoice =
  | { kind: 'none' }
  | { kind: 'home' }
  // link: the map's copy of a place typed in by hand, linked to it on save (0004)
  | { kind: 'venue'; venue: Venue; link?: OsmPlace }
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
  if (c.venue) {
    if (c.venue.kind === 'home') return { kind: 'home' };
    return c.link ? { kind: 'venue', venue: c.venue, link: c.link } : { kind: 'venue', venue: c.venue };
  }
  return { kind: 'osm', place: c.osm! };
}

/** The same place (a group place's link to the map doesn't count: see sameLink). */
export function sameChoice(a: PlaceChoice, b: PlaceChoice): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'venue' && b.kind === 'venue') return a.venue.id === b.venue.id;
  if (a.kind === 'osm' && b.kind === 'osm') return a.place.osm_type === b.place.osm_type && a.place.osm_id === b.place.osm_id;
  if (a.kind === 'custom' && b.kind === 'custom') return a.id === b.id;
  return true;
}

/**
 * A group place typed in by hand, with the map's copy of it if `candidates`
 * holds one, however it was picked: saving it then links the two (0004).
 */
export function withLink(p: PlaceChoice, candidates: Candidate[]): PlaceChoice {
  if (p.kind !== 'venue' || p.link || p.venue.osm_id != null) return p;
  const c = candidates.find((x) => x.venue?.id === p.venue.id && x.link);
  return c?.link ? { ...p, link: c.link } : p;
}

/** The same place, and the same map copy to link it to. */
export function sameLink(a: PlaceChoice, b: PlaceChoice): boolean {
  if (!sameChoice(a, b)) return false;
  if (a.kind !== 'venue' || b.kind !== 'venue') return true;
  return a.link?.osm_type === b.link?.osm_type && a.link?.osm_id === b.link?.osm_id;
}

/**
 * Whether the phone's position says where this beer was drunk (see
 * phoneIsAt): only then is it saved with the log, a place typed in by hand
 * pinned there, and what the map found around the phone shared with the group
 * (migration 0003). Never for Home or No place.
 */
export function choiceIsHere(p: PlaceChoice, pos: Position | null, drunkAt: string, now = Date.now()): boolean {
  const at = Date.parse(drunkAt);
  switch (p.kind) {
    case 'none':
    case 'home':
      return false;
    case 'custom':
      return phoneIsAt('typed', pos, at, now);
    case 'venue':
      // a place typed in by hand may have no pin (or a rough one): its map copy says where it is
      return p.venue.kind !== 'home' && phoneIsAt(p.link ?? p.venue, pos, at, now);
    case 'osm':
      return phoneIsAt(p.place, pos, at, now);
  }
}

/**
 * What log_beer is sent. Details travel with ids so a place made offline still
 * resolves. `pos`: where a place typed in by hand is pinned (null: nowhere).
 */
export function venueRef(p: PlaceChoice, pos: Position | null): VenueRef {
  switch (p.kind) {
    case 'none':
      return null;
    case 'home':
      return { home: true };
    case 'venue': {
      const v = p.venue;
      if (v.kind === 'home') return { home: true };
      // a place typed in by hand, picked as its map copy: the server links the two (0004)
      if (p.link && v.osm_id == null) {
        return {
          ...(UUID_RE.test(v.id) ? { id: v.id } : {}),
          osm_type: p.link.osm_type,
          osm_id: p.link.osm_id,
          name: v.name,
          kind: v.kind === 'other' ? p.link.kind : v.kind,
          lat: p.link.lat,
          lng: p.link.lng,
          address: v.address ?? p.link.address,
        };
      }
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
  /** the beer is from earlier: where the phone is now doesn't say where it was */
  earlier?: boolean;
  onOpen: () => void;
}

/** The one-line summary on the log screen. */
export function PlaceRow({ choice, auto, distance, loc, osm, nearby, earlier, onOpen }: RowProps) {
  let sub: string;
  if (choice.kind !== 'none') {
    sub = [auto ? 'Picked from your location' : null, distance != null ? distanceText(distance) : null].filter(Boolean).join(' · ');
  } else if (earlier) sub = 'This beer is from earlier: tap to pick where you were';
  else if (loc === 'finding' || osm === 'loading') sub = 'Finding where you are…';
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
  /** the beer is from earlier than a few hours ago: the first list is where the phone is now */
  earlier?: boolean;
  /** what happens to the position of a place typed in by hand */
  customNote: string;
  /** searches the map by name or postcode, on a tap */
  onSearch: (query: string, signal: AbortSignal) => Promise<PlaceSearchResult>;
  onRetry: () => void;
  onPick: (p: PlaceChoice) => void;
  onClose: () => void;
}

function CandidateRow({ c, value, withAddress, onPick }: { c: Candidate; value: PlaceChoice; withAddress?: boolean; onPick: (p: PlaceChoice) => void }) {
  const choice = candidateChoice(c);
  const on = sameChoice(choice, value);
  return (
    <button className="item" onClick={() => onPick(choice)} aria-pressed={on}>
      <Icon name="pin" />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
          {c.name}
        </span>
        <span className="small muted ellipsis" style={{ display: 'block' }}>
          {[
            KIND_LABEL[c.kind],
            withAddress ? c.address : null,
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
}

export function PlaceSheet(props: SheetProps) {
  const { value, candidates, venues, loc, osm, osmWhy, remembered, earlier, customNote, onSearch, onRetry, onPick, onClose } = props;
  const [custom, setCustom] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<VenueKind>('pub');
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<PlaceSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchRef = useRef<AbortController | null>(null);
  useEffect(() => () => searchRef.current?.abort(), []);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (found || searchError) resultsRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, [found, searchError]);

  const query = search.trim();
  const postcode = asPostcode(query);
  const saved = useMemo(() => {
    const q = normText(search);
    const list = venues.filter((v) => v.kind !== 'home');
    return (q ? list.filter((v) => normText(v.name).includes(q)) : []).slice(0, 8);
  }, [venues, search]);

  async function searchMap() {
    if (query.length < 2 || searching) return;
    searchRef.current?.abort();
    const ctrl = new AbortController();
    searchRef.current = ctrl;
    setSearching(true);
    setSearchError(null);
    setFound(null);
    try {
      const result = await onSearch(query, ctrl.signal);
      if (!ctrl.signal.aborted) setFound(result);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setSearchError(e instanceof PlaceSearchError ? e.message : 'Couldn’t search the map. Try again in a minute.');
    } finally {
      if (!ctrl.signal.aborted) setSearching(false);
    }
  }

  const pick = (p: PlaceChoice) => {
    onPick(p);
    onClose();
  };

  // For a beer from earlier, finding the place comes first: where the phone is
  // now is only a guess at where it was.
  const nearbyPart = (
    <>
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
        <>
          {earlier && <div className="small muted">Near you now</div>}
          <div className="list">
            {candidates.map((c) => (
              <CandidateRow key={c.key} c={c} value={value} onPick={pick} />
            ))}
          </div>
        </>
      )}
    </>
  );
  const findPart = (
    <>
      <label className="field">
        Find a place
        <input
          className="input"
          type="search"
          enterKeyHint="search"
          value={search}
          onChange={(e) => {
            // results and errors are for the words searched: clear them when the words change
            searchRef.current?.abort();
            setSearch(e.target.value);
            setFound(null);
            setSearchError(null);
            setSearching(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void searchMap();
            }
          }}
          placeholder="A name, or a postcode"
        />
        <span className="small muted">Places the group has used show as you type. For anywhere else, search the map.</span>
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

      {query.length >= 2 && (
        <button className="btn block" disabled={searching} onClick={() => void searchMap()}>
          <Icon name="search" size={18} /> {postcode ? `Find places near ${postcode}` : `Search the map for “${query}”`}
        </button>
      )}
      {(searching || searchError || found) && (
        <div ref={resultsRef} className="stack" style={{ scrollMarginTop: 12 }}>
          {searching && (
            <Banner kind="info" icon="search">
              Searching the map…
            </Banner>
          )}
          {searchError && <Banner kind="warn">{searchError}</Banner>}
          {found && (
            <>
              <div className="small muted">{found.heading}</div>
              {found.note && <Banner kind="warn">{found.note}</Banner>}
              <div className="list">
                {found.candidates.map((c) => (
                  <CandidateRow key={c.key} c={c} value={value} withAddress onPick={pick} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </>
  );

  return (
    <Sheet title={earlier ? 'Where were you?' : 'Where are you?'} onClose={onClose}>
      <div className="stack">
        {earlier ? findPart : nearbyPart}
        {earlier && nearbyPart}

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

        {!earlier && findPart}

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
            <div className="small muted">{customNote}</div>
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
