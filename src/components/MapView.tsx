// The picture on the map screen, with its own legend. Each design (see the
// map/* branches) replaces this file; this stand-in lists the areas so the
// screen works on its own.
import { pintsText } from '../lib/format';
import type { MapData } from '../lib/map';
import type { Profile } from '../lib/types';

export function MapView({ data }: { data: MapData; profiles: Profile[]; who: string | null }) {
  return (
    <ul className="stack" style={{ gap: 6, margin: 0, padding: 0, listStyle: 'none' }}>
      {data.areas.map((a) => (
        <li key={a.key} className="spread">
          <span>{a.name}</span>
          <span className="muted">{pintsText(a.pints)}</span>
        </li>
      ))}
    </ul>
  );
}
