// The picture on the map screen: option 1, a street map. Leaflet and its
// styles load only when the screen opens (about 45 KB), not with the app.
import { lazy, Suspense } from 'react';
import type { MapData } from '../lib/map';
import type { Profile } from '../lib/types';

const StreetMap = lazy(() => import('./StreetMap'));

export function MapView(props: { data: MapData; profiles: Profile[]; who: string | null }) {
  return (
    <Suspense fallback={<div className="street-map small muted">Loading the map…</div>}>
      <StreetMap {...props} />
    </Suspense>
  );
}
