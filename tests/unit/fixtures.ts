// Small builders for the data the stats engine works on.
import { beerKey } from '../../src/lib/normalize';
import type { Beer, Log, Profile, Settings, Venue } from '../../src/lib/types';

const STAMP = '2026-12-01T00:00:00.000Z';

export function settings(over: Partial<Settings> = {}): Settings {
  return {
    id: 1,
    challenge_name: 'Beer 1000',
    target: 1000,
    // midnight in London, which is UTC in winter
    starts_at: '2027-01-01T00:00:00.000Z',
    ends_at: '2028-01-01T00:00:00.000Z',
    timezone: 'Europe/London',
    min_volume_ml: 0,
    count_alcohol_free: true,
    count_cider: true,
    photo_required: true,
    max_members: 3,
    updated_at: STAMP,
    updated_by: null,
    ...over,
  };
}

export function profile(id: string, name: string, slot: number): Profile {
  return { id, display_name: name, colour_slot: slot, created_at: STAMP, updated_at: STAMP };
}

export function beer(id: string, name: string, brewery: string, over: Partial<Beer> = {}): Beer {
  return {
    id,
    name,
    brewery,
    style: 'Pale Ale',
    abv: 4.5,
    beer_key: beerKey(brewery, name),
    merged_into: null,
    merged_by: null,
    merged_at: null,
    created_by: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  };
}

export function venue(id: string, name: string, over: Partial<Venue> = {}): Venue {
  return {
    id,
    name,
    kind: 'pub',
    osm_type: null,
    osm_id: null,
    lat: null,
    lng: null,
    address: null,
    created_by: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...over,
  };
}

let n = 0;
export function log(user_id: string, beer_id: string, drunk_at: string, over: Partial<Log> = {}): Log {
  n += 1;
  return {
    id: `log-${String(n).padStart(4, '0')}`,
    user_id,
    beer_id,
    venue_id: null,
    drunk_at,
    rating: 7,
    volume_ml: 568,
    serve: null,
    price_pence: null,
    note: null,
    photo_path: `${user_id}/photo-${n}.jpg`,
    thumb_path: `${user_id}/photo-${n}-t.jpg`,
    lat: null,
    lng: null,
    accuracy_m: null,
    created_at: drunk_at,
    updated_at: drunk_at,
    deleted_at: null,
    ...over,
  };
}

export const byId = <T extends { id: string }>(rows: T[]): Record<string, T> => Object.fromEntries(rows.map((r) => [r.id, r]));
