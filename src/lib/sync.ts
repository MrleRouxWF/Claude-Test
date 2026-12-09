// Talking to the backend. Logging works offline: a new log goes into the
// outbox on the phone first, then uploads (photo, then the log) whenever
// there is signal. Upload is idempotent (the log id is made on the phone),
// so a retry after a dropped connection never creates a duplicate.
import { sb } from './config';
import * as idb from './db';
import { getState, setState, subscribe, toast } from './store';
import type { Beer, BeerList, DataState, ListsAnswer, LogBundle, LogPayload, OutboxItem, Profile, Settings, Snapshot, Venue } from './types';
import { emptyData } from './types';
import { parseSharedPlaces, searchRadius, type OsmPlace, type Position } from './venues';

class TransientError extends Error {}

const PULL_OVERLAP_MS = 2 * 60_000;

function isTransient(status: number | undefined) {
  return !status || status === 401 || status === 408 || status === 429 || status >= 500;
}

interface RpcResult<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
  status: number;
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = (await sb().rpc(fn, args)) as unknown as RpcResult<T>;
  if (res.error) {
    if (isTransient(res.status)) throw new TransientError(res.error.message || 'No connection');
    throw new Error(res.error.message);
  }
  return res.data as T;
}

/** For screens: friendly error text. */
export function errorText(e: unknown): string {
  if (e instanceof TransientError) return "Couldn’t reach the server. Check your signal and try again.";
  return e instanceof Error ? e.message : String(e);
}

// ------------------------------------------------------------ persistence

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lastSaved: DataState | null = null;
subscribe(() => {
  const { data } = getState();
  if (data === lastSaved || !data.userId) return;
  lastSaved = data;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void idb.saveData(getState().data), 400);
});

export async function loadLocal(userId: string) {
  const [data, outbox] = await Promise.all([idb.loadData(), idb.loadOutbox()]);
  // data saved by an older version lacks newer fields (lists)
  const mine = data && data.userId === userId ? { ...emptyData(userId), ...data } : emptyData(userId);
  setState({ data: mine, outbox: outbox.filter((o) => o.userId === userId) });
}

// ------------------------------------------------------------ merging

function mergeRows<T extends { id: string }>(into: Record<string, T>, rows: T[]) {
  for (const r of rows) into[r.id] = r;
}

export function applySnapshot(snap: Snapshot) {
  setState((s) => {
    const base = snap.full ? emptyData(s.userId) : s.data;
    const data: DataState = {
      ...base,
      // lists come from get_lists, not the snapshot
      lists: s.data.lists,
      listsTime: s.data.listsTime,
      listsOff: s.data.listsOff,
      settings: snap.settings,
      profiles: Object.fromEntries(snap.profiles.map((p) => [p.id, p])),
      beers: { ...base.beers },
      venues: { ...base.venues },
      logs: { ...base.logs },
      serverTime: snap.server_time,
      userId: s.userId,
    };
    mergeRows(data.beers, snap.beers);
    mergeRows(data.venues, snap.venues);
    for (const l of snap.logs) {
      if (l.deleted_at) delete data.logs[l.id];
      else data.logs[l.id] = l;
    }
    return { data, sync: { ...s.sync, lastPull: new Date().toISOString(), offline: false, error: null } };
  });
}

function applyBundle(b: LogBundle) {
  setState((s) => {
    const data = { ...s.data, beers: { ...s.data.beers }, venues: { ...s.data.venues }, logs: { ...s.data.logs } };
    data.beers[b.beer.id] = b.beer;
    if (b.venue) data.venues[b.venue.id] = b.venue;
    if (b.log.deleted_at) delete data.logs[b.log.id];
    else data.logs[b.log.id] = b.log;
    return { data };
  });
}

function applyRows(patch: { beers?: Beer[]; venues?: Venue[]; profiles?: Profile[]; settings?: Settings }) {
  setState((s) => {
    const data = { ...s.data };
    if (patch.beers) mergeRows((data.beers = { ...data.beers }), patch.beers);
    if (patch.venues) mergeRows((data.venues = { ...data.venues }), patch.venues);
    if (patch.profiles) mergeRows((data.profiles = { ...data.profiles }), patch.profiles);
    if (patch.settings) data.settings = patch.settings;
    return { data };
  });
}

// ------------------------------------------------------------ pull / push

let pulling: Promise<void> | null = null;

export function pull(full = false): Promise<void> {
  if (pulling) return pulling;
  pulling = (async () => {
    const { serverTime } = getState().data;
    const since = !full && serverTime ? new Date(Date.parse(serverTime) - PULL_OVERLAP_MS).toISOString() : null;
    try {
      const snap = await call<Snapshot>('get_snapshot', since ? { p_since: since } : {});
      applySnapshot(snap);
    } catch (e) {
      setState((s) => ({
        sync: { ...s.sync, offline: e instanceof TransientError, error: e instanceof TransientError ? null : errorText(e) },
      }));
    }
  })().finally(() => {
    pulling = null;
  });
  return pulling;
}

async function upload(path: string, blob: Blob) {
  const { error } = await sb().storage.from('photos').upload(path, blob, {
    upsert: true,
    contentType: 'image/jpeg',
    cacheControl: '31536000',
  });
  if (error) {
    const status = (error as { status?: number; statusCode?: string }).status ?? Number((error as { statusCode?: string }).statusCode);
    if (isTransient(Number.isFinite(status) ? status : undefined)) throw new TransientError(error.message);
    throw new Error(`Photo upload failed: ${error.message}`);
  }
}

// The in-memory outbox is updated synchronously, before the IndexedDB write,
// so a check of the latest revision and the save that follows it can't be
// split by an edit made in between.
function saveItem(item: OutboxItem): Promise<void> {
  setState((s) => ({ outbox: s.outbox.map((o) => (o.id === item.id ? item : o)) }));
  return idb.putOutbox(item);
}

function dropItem(id: string): Promise<void> {
  setState((s) => ({ outbox: s.outbox.filter((o) => o.id !== id) }));
  return idb.deleteOutbox(id);
}

const revOf = (o: OutboxItem | undefined) => o?.rev ?? 0;
const latestItem = (id: string) => getState().outbox.find((o) => o.id === id);

/**
 * Upload one item. Returns 'changed' when the log was edited on this phone
 * while it was uploading: the newer version is then sent on the next pass.
 */
async function pushOne(item: OutboxItem): Promise<'done' | 'changed'> {
  if (item.photo && !item.photoUploaded) {
    // a new path per revision, so a replaced photo is never served from cache
    const base = `${item.userId}/${item.id}${item.rev ? `-r${item.rev}` : ''}`;
    await upload(`${base}.jpg`, item.photo);
    if (item.thumb) await upload(`${base}-t.jpg`, item.thumb);
    const uploaded: OutboxItem = {
      ...item,
      photoUploaded: true,
      payload: { ...item.payload, photo_path: `${base}.jpg`, thumb_path: item.thumb ? `${base}-t.jpg` : `${base}.jpg` },
    };
    if (revOf(latestItem(item.id)) !== revOf(item)) return 'changed';
    await saveItem(uploaded);
    item = uploaded;
  }
  const bundle = await call<LogBundle>(item.created ? 'update_log' : 'log_beer', { p: item.payload });
  applyBundle(bundle);
  const latest = latestItem(item.id);
  if (latest && revOf(latest) !== revOf(item)) {
    await saveItem({ ...latest, created: true });
    return 'changed';
  }
  await dropItem(item.id);
  return 'done';
}

let pushing: Promise<void> | null = null;

export function flushOutbox(): Promise<void> {
  if (pushing) return pushing;
  let again = false;
  pushing = (async () => {
    const queue = getState().outbox.filter((o) => !o.failed && o.userId === getState().userId);
    if (!queue.length) return;
    setState((s) => ({ sync: { ...s.sync, busy: true } }));
    for (const queued of queue) {
      const item = latestItem(queued.id);
      if (!item || item.failed) continue;
      try {
        if ((await pushOne(item)) === 'changed') again = true;
      } catch (e) {
        const now = latestItem(item.id);
        if (!now) continue;
        if (e instanceof TransientError || !navigator.onLine) {
          await saveItem({ ...now, attempts: now.attempts + 1, lastError: errorText(e) });
          setState((s) => ({ sync: { ...s.sync, offline: true } }));
          again = false;
          break;
        }
        await saveItem({ ...now, attempts: now.attempts + 1, lastError: errorText(e), failed: true });
        toast(`A log couldn’t upload: ${errorText(e)}`, 'bad', 6000);
      }
    }
  })().finally(() => {
    setState((s) => ({ sync: { ...s.sync, busy: false } }));
    pushing = null;
    if (again) setTimeout(() => void flushOutbox(), 300);
  });
  return pushing;
}

export async function syncNow(full = false) {
  await flushOutbox();
  await pull(full);
  await pullLists(full);
}

// ------------------------------------------------------------ beer lists

let pullingLists: Promise<void> | null = null;

/**
 * Lists arrive separately from the snapshot (migration 0002). A database
 * without them answers 404, and the app says lists aren't switched on.
 */
export function pullLists(full = false): Promise<void> {
  if (pullingLists) return pullingLists;
  pullingLists = (async () => {
    const { listsTime } = getState().data;
    const since = !full && listsTime ? new Date(Date.parse(listsTime) - PULL_OVERLAP_MS).toISOString() : null;
    const res = (await sb().rpc('get_lists', since ? { p_since: since } : {})) as unknown as RpcResult<ListsAnswer>;
    if (res.error) {
      const missing = res.status === 404 || res.error.code === 'PGRST202' || res.error.code === '42883';
      if (missing) setState((s) => ({ data: { ...s.data, listsOff: true } }));
      return; // no signal or a hiccup: keep the lists this phone has
    }
    const answer = res.data!;
    setState((s) => {
      const lists = answer.full ? {} : { ...s.data.lists };
      for (const l of answer.lists) {
        if (l.deleted_at) delete lists[l.id];
        else lists[l.id] = l;
      }
      return { data: { ...s.data, lists, listsTime: answer.server_time, listsOff: false } };
    });
  })()
    .catch(() => {
      /* offline */
    })
    .finally(() => {
      pullingLists = null;
    });
  return pullingLists;
}

export interface ListDraft {
  id: string;
  name: string;
  note: string | null;
  items: Array<{ name: string; brewery: string; style: string | null; abv: number | null }>;
}

/** Saving a list needs signal (it's planning, done before the pub). */
export async function saveList(draft: ListDraft): Promise<BeerList> {
  const list = await call<BeerList>('save_beer_list', { p: draft });
  setState((s) => ({ data: { ...s.data, lists: { ...s.data.lists, [list.id]: list } } }));
  return list;
}

export async function deleteList(id: string): Promise<void> {
  await call('delete_beer_list', { p_id: id });
  setState((s) => {
    const lists = { ...s.data.lists };
    delete lists[id];
    return { data: { ...s.data, lists } };
  });
}

// ------------------------------------------------------------ map places

// Places the free map services found, shared by the group (migration 0003) so
// a phone can still list nearby pubs when those services are down. Both calls
// are best effort: with no signal, or a database without 0003, nothing is
// shared and nothing comes back, and the place sheet works as before.

/** Shares what this phone's map lookup found. Only called when a beer is logged at a place (see sharesPlaces). */
export async function shareMapPlaces(places: OsmPlace[]): Promise<void> {
  if (!places.length) return;
  try {
    await sb().rpc('save_map_places', { p_places: places.slice(0, 100) });
  } catch {
    /* offline: the places are kept on this phone anyway */
  }
}

/** Places the group's lookups found around `pos` (searched for, not saved). */
export async function sharedPlacesNear(pos: Position, signal?: AbortSignal): Promise<OsmPlace[]> {
  try {
    let query = sb().rpc('map_places_near', {
      p_lat: Number(pos.lat.toFixed(4)),
      p_lng: Number(pos.lng.toFixed(4)),
      p_radius: Math.round(searchRadius(pos)),
    });
    if (signal) query = query.abortSignal(signal);
    const res = (await query) as unknown as RpcResult<unknown>;
    return res.error ? [] : parseSharedPlaces(res.data);
  } catch {
    return [];
  }
}

export async function enqueue(item: OutboxItem) {
  setState((s) => ({ outbox: [...s.outbox.filter((o) => o.id !== item.id), item] }));
  await idb.putOutbox(item);
  void syncNow();
}

/** Fields of a log the form can change (photo handled separately). */
export type LogFields = Omit<LogPayload, 'id' | 'photo_path' | 'thumb_path'>;

/**
 * Save an edit to one of my logs. Works offline: the edit joins the outbox
 * (as a new upload if the log hasn't reached the server yet, otherwise as an
 * update) and goes when there is signal.
 */
export async function saveLogEdit(id: string, fields: LogFields, newPhoto?: { photo: Blob; thumb: Blob }) {
  const s = getState();
  const latest = s.outbox.find((o) => o.id === id);
  const synced = s.data.logs[id];
  if (!latest && !synced) throw new Error('That log no longer exists');
  if (!latest && synced.user_id !== s.userId) throw new Error('You can only change your own logs');

  const payload: LogPayload = { id, ...fields };
  let photo = latest?.photo;
  let thumb = latest?.thumb;
  let photoUploaded = latest?.photoUploaded;
  if (newPhoto) {
    photo = newPhoto.photo;
    thumb = newPhoto.thumb;
    photoUploaded = false;
  } else if (latest) {
    if (latest.payload.photo_path !== undefined) payload.photo_path = latest.payload.photo_path;
    if (latest.payload.thumb_path !== undefined) payload.thumb_path = latest.payload.thumb_path;
  } else {
    payload.photo_path = synced.photo_path;
    payload.thumb_path = synced.thumb_path;
  }

  const item: OutboxItem = {
    id,
    userId: latest?.userId ?? synced.user_id,
    createdAt: latest?.createdAt ?? synced.created_at,
    payload,
    photo,
    thumb,
    photoUploaded,
    attempts: latest?.attempts ?? 0,
    rev: (latest?.rev ?? 0) + 1,
    created: latest ? latest.created : true,
  };
  // keep its place in the queue
  setState((st) => ({ outbox: latest ? st.outbox.map((o) => (o.id === id ? item : o)) : [...st.outbox, item] }));
  await idb.putOutbox(item);
  void flushOutbox();
}

export async function discardPending(id: string) {
  await dropItem(id);
}

export async function retryFailed() {
  for (const item of getState().outbox.filter((o) => o.failed)) await saveItem({ ...item, failed: false });
  await flushOutbox();
}

let started = false;
/** Keep in step: on start, when signal returns, when the app comes back to the front, and every minute. */
export function startAutoSync() {
  if (started) return;
  started = true;
  window.addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && getState().phase === 'ready') void syncNow();
  }, 60_000);
}

// ------------------------------------------------------------ edits (online)

export async function deleteLog(id: string) {
  await call('delete_log', { p_id: id });
  if (getState().outbox.some((o) => o.id === id)) await dropItem(id);
  setState((s) => {
    const logs = { ...s.data.logs };
    delete logs[id];
    return { data: { ...s.data, logs } };
  });
}

export async function updateBeer(patch: { id: string; name?: string; brewery?: string; style?: string | null; abv?: number | null }) {
  applyRows({ beers: [await call<Beer>('update_beer', { p: patch })] });
}

export async function mergeBeers(from: string, into: string) {
  const r = await call<{ beer: Beer; merged: Beer }>('merge_beers', { p_from: from, p_into: into });
  applyRows({ beers: [r.beer, r.merged] });
  await pull(); // logs moved to the surviving beer
}

export async function updateVenue(patch: { id: string; name: string }) {
  applyRows({ venues: [await call<Venue>('update_venue', { p: patch })] });
}

export async function updateProfile(name: string, slot: number) {
  applyRows({ profiles: [await call<Profile>('update_profile', { p_display_name: name, p_colour_slot: slot })] });
}

export async function updateSettings(patch: Partial<Settings>) {
  applyRows({ settings: await call<Settings>('update_settings', { p: patch }) });
}

export async function checkInvite(code: string): Promise<{ ok: boolean; reason?: string }> {
  return call('check_invite', { p_code: code });
}

export async function signOutEverywhere() {
  await sb().auth.signOut();
  await idb.clearAll();
  setState({ data: emptyData(), outbox: [], userId: null, email: null, phase: 'signedOut' });
}
