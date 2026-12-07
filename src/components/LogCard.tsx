import { beerLine, timeAgo } from '../lib/format';
import type { Stats } from '../lib/stats';
import { liveBeer, type View } from '../lib/store';
import type { Log } from '../lib/types';
import { Avatar, Thumb } from './common';

/** One log in a feed: photo, beer, who, where, when, rating, and its "#N" if it was a first find. */
export function LogCard({ log, view, stats, now, showPerson = true }: { log: Log; view: View; stats: Stats | null; now: number; showPerson?: boolean }) {
  const beer = liveBeer(view.beers, log.beer_id);
  const venue = log.venue_id ? view.venues[log.venue_id] : undefined;
  const person = view.profile[log.user_id];
  const n = stats?.uniqueNumber.get(log.id);
  const practice = stats?.season === 'practice';
  return (
    <a className="item" href={`#/beer/${beer?.id ?? log.beer_id}`}>
      <Thumb path={log.thumb_path ?? log.photo_path} local={log.local_thumb} alt={beer?.name} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="row" style={{ gap: 6 }}>
          <span className="ellipsis" style={{ fontWeight: 700 }}>
            {beer?.name ?? 'Unknown beer'}
          </span>
          {n != null && <span className="badge new">{practice ? `P${n}` : `#${n}`}</span>}
        </span>
        <span className="small muted ellipsis" style={{ display: 'block' }}>
          {beer ? beerLine(beer.brewery, beer.style, beer.abv) : ''}
        </span>
        <span className="row small muted" style={{ gap: 6, marginTop: 2, minWidth: 0 }}>
          {showPerson && <Avatar profile={person} size="sm" />}
          <span className="ellipsis">
            {[showPerson ? person?.display_name : null, venue?.name, timeAgo(log.drunk_at, now)].filter(Boolean).join(' · ')}
          </span>
        </span>
      </span>
      <span style={{ textAlign: 'right', flex: 'none' }}>
        <span className="score" style={{ fontSize: 20, display: 'block' }} aria-label={`Rated ${log.rating} out of 10`}>
          {log.rating}
        </span>
        {log.failed ? (
          <span className="badge failed">Not sent</span>
        ) : log.pending ? (
          <span className="badge pending">Waiting</span>
        ) : null}
      </span>
    </a>
  );
}
