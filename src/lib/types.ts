// Shapes of the rows the database sends (see supabase/migrations).

export type VenueKind = 'pub' | 'bar' | 'brewery' | 'restaurant' | 'club' | 'shop' | 'hotel' | 'home' | 'other';
export type Serve = 'cask' | 'keg' | 'can' | 'bottle' | 'other';

export interface Settings {
  id: number;
  challenge_name: string;
  target: number;
  starts_at: string;
  ends_at: string;
  timezone: string;
  min_volume_ml: number;
  count_alcohol_free: boolean;
  count_cider: boolean;
  photo_required: boolean;
  max_members: number;
  updated_at: string;
  updated_by: string | null;
}

export interface Profile {
  id: string;
  display_name: string;
  colour_slot: number;
  created_at: string;
  updated_at: string;
}

export interface Beer {
  id: string;
  name: string;
  brewery: string;
  style: string | null;
  abv: number | null;
  beer_key: string;
  merged_into: string | null;
  merged_by: string | null;
  merged_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Venue {
  id: string;
  name: string;
  kind: VenueKind;
  osm_type: 'node' | 'way' | 'relation' | null;
  osm_id: number | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Log {
  id: string;
  user_id: string;
  beer_id: string;
  venue_id: string | null;
  drunk_at: string;
  rating: number;
  volume_ml: number;
  serve: Serve | null;
  price_pence: number | null;
  note: string | null;
  photo_path: string | null;
  thumb_path: string | null;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  /** client-only: still waiting in the outbox */
  pending?: boolean;
  /** client-only: the outbox item failed and needs attention */
  failed?: boolean;
  /** client-only: object URL for a photo that hasn't uploaded yet */
  local_thumb?: string;
}

export interface Snapshot {
  server_time: string;
  full: boolean;
  settings: Settings;
  profiles: Profile[];
  beers: Beer[];
  venues: Venue[];
  logs: Log[];
}

export interface LogBundle {
  log: Log;
  beer: Beer;
  venue: Venue | null;
}

// ---- what the phone sends to log_beer -------------------------------

export type BeerRef =
  | { id: string }
  | { id?: string; name: string; brewery: string; style?: string | null; abv?: number | null };

export type VenueRef =
  | null
  | { home: true }
  | { id: string }
  | {
      id?: string;
      osm_type?: 'node' | 'way' | 'relation';
      osm_id?: number;
      name: string;
      kind: VenueKind;
      lat?: number | null;
      lng?: number | null;
      address?: string | null;
    };

export interface LogPayload {
  id: string;
  beer: BeerRef;
  venue: VenueRef;
  rating: number;
  volume_ml: number;
  serve: Serve | null;
  drunk_at: string;
  price_pence: number | null;
  note: string | null;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  photo_path?: string | null;
  thumb_path?: string | null;
}

export interface OutboxItem {
  id: string; // = log id
  userId: string;
  createdAt: string;
  payload: LogPayload;
  photo?: Blob;
  thumb?: Blob;
  photoUploaded?: boolean;
  attempts: number;
  lastError?: string;
  failed?: boolean;
  /** bumped on every edit, so an upload in flight can tell it went stale */
  rev?: number;
  /** the log already exists on the server: this item carries an edit (update_log) */
  created?: boolean;
}

// ---- beer lists (supabase/migrations/0002_beer_lists.sql) -------------

export interface ListItem {
  pos: number;
  name: string;
  brewery: string;
  style: string | null;
  abv: number | null;
  beer_key: string;
}

export interface BeerList {
  id: string;
  name: string;
  note: string | null;
  item_count: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  items: ListItem[];
}

export interface ListsAnswer {
  server_time: string;
  full: boolean;
  lists: BeerList[];
}

export interface DataState {
  settings: Settings | null;
  profiles: Record<string, Profile>;
  beers: Record<string, Beer>;
  venues: Record<string, Venue>;
  logs: Record<string, Log>;
  serverTime: string | null;
  userId: string | null;
  lists: Record<string, BeerList>;
  listsTime: string | null;
  /** the database doesn't have lists yet (migration 0002 not applied) */
  listsOff: boolean;
}

export const emptyData = (userId: string | null = null): DataState => ({
  settings: null,
  profiles: {},
  beers: {},
  venues: {},
  logs: {},
  serverTime: null,
  userId,
  lists: {},
  listsTime: null,
  listsOff: false,
});
