// The picture on the map screen: the places as stars over a street map.
// Leaflet and its styles load only when the screen opens (about 45 KB), not
// with the app; the service worker keeps them, so it opens offline too.
import { Component, lazy, Suspense, type ReactNode } from 'react';
import type { MapData } from '../lib/map';
import type { Profile } from '../lib/types';

const StarMap = lazy(() => import('./StarMap'));

export function MapView({ extra, ...props }: { data: MapData; profiles: Profile[]; who: string | null; extra?: ReactNode }) {
  // until the picture is here (or if it can't be), the table is still a tap away
  const waiting = (text: string) => (
    <div className="map-fill">
      <div className="mode-row end">{extra}</div>
      <div className="map-wait small muted">{text}</div>
    </div>
  );
  return (
    <LoadFailed fallback={waiting('The map couldn’t load. The table has the same numbers.')}>
      <Suspense fallback={waiting('Loading the map…')}>
        <StarMap {...props} extra={extra} />
      </Suspense>
    </LoadFailed>
  );
}

/** If the map's code can't be fetched, say so here rather than lose the whole screen. */
class LoadFailed extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
