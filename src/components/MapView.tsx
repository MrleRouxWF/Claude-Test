// The picture on the map screen: the places as stars over a street map.
// Leaflet and its styles load only when the screen opens (about 45 KB), not
// with the app; the service worker keeps them, so it opens offline too.
import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { MapData } from '../lib/map';
import type { Profile } from '../lib/types';

const StarMap = lazy(() => import('./StarMap'));

export function MapView(props: { data: MapData; profiles: Profile[]; who: string | null }) {
  return (
    <LoadFailed>
      <Suspense fallback={<div className="star-map map-wait small muted">Loading the map…</div>}>
        <StarMap {...props} />
      </Suspense>
    </LoadFailed>
  );
}

/** If the map's code can't be fetched, say so here rather than lose the whole screen. */
class LoadFailed extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="star-map map-wait small muted">The map couldn’t load. The table has the same numbers.</div>
    ) : (
      this.props.children
    );
  }
}
