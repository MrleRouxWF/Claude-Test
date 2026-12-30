// The picture on the map screen: option 3, the beer compass, drawn in SVG.
// It needs no map server or extra download, so it works with no signal.
import type { MapData } from '../lib/map';
import type { Profile } from '../lib/types';
import Compass from './Compass';

export function MapView(props: { data: MapData; profiles: Profile[]; who: string | null }) {
  return <Compass {...props} />;
}
