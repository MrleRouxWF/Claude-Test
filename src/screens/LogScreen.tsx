import { useEffect, useMemo, useRef, useState } from 'react';
import { BeerPicker, choiceAbv, choiceStyle, fromListItem, type BeerChoice, type Prefill } from '../components/BeerPicker';
import { CameraView } from '../components/CameraView';
import { Banner, Confirm, Sheet, Topbar, useSignedUrl } from '../components/common';
import { Icon } from '../components/Icon';
import {
  candidateChoice,
  choiceIsHere,
  PlaceRow,
  PlaceSheet,
  sameChoice,
  sameLink,
  venueRef,
  withLink,
  type LocState,
  type OsmState,
  type PlaceChoice,
} from '../components/PlacePicker';
import { clockTime, money } from '../lib/format';
import { useAllLists, useLocal } from '../lib/hooks';
import { inAppCamera } from '../lib/camera';
import { compressPhoto, type Compressed } from '../lib/photos';
import { RATINGS, ratingWords } from '../lib/ratings';
import { back, replace, useRoute } from '../lib/router';
import { starterList } from '../lib/starter';
import { computeStats, currentSeason, INELIGIBLE_TEXT, previewLog, ruleCheck } from '../lib/stats';
import { getState, liveBeer, toast, useApp, useView, type View } from '../lib/store';
import { MEASURES } from '../lib/styles';
import { deleteLog, discardPending, enqueue, errorText, saveLogEdit, shareMapPlaces, sharedPlacesNear, type LogFields } from '../lib/sync';
import { fromLocalInputValue, toLocalInputValue } from '../lib/time';
import type { Beer, BeerRef, Log, Serve } from '../lib/types';
import { uuid } from '../lib/uuid';
import { parsePrice } from '../lib/parse';
import { searchPlaces } from '../lib/placeSearch';
import {
  beerIsRecent,
  fetchOsmPlaces,
  getPosition,
  haversine,
  loadPlaceMemory,
  mergePlaces,
  NoPlacesError,
  phoneIsAt,
  placesNear,
  rankCandidates,
  rememberPlaces,
  savePlaceMemory,
  type OsmPlace,
  type Position,
} from '../lib/venues';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SERVES: Array<{ key: Serve; label: string }> = [
  { key: 'cask', label: 'Cask' },
  { key: 'keg', label: 'Keg' },
  { key: 'can', label: 'Can' },
  { key: 'bottle', label: 'Bottle' },
  { key: 'other', label: 'Other' },
];

// Nearby places are cached so a second beer in the same pub doesn't ask the map again.
type Lookup = { pos: Position; at: number; places: OsmPlace[] };
let osmCache: Lookup | null = null;
function cachedOsm(pos: Position): Lookup | null {
  if (!osmCache || Date.now() - osmCache.at > 30 * 60_000) return null;
  return haversine(pos.lat, pos.lng, osmCache.pos.lat, osmCache.pos.lng) < 150 ? osmCache : null;
}
// the lookup whose places were last shared with the group (a second beer in the same pub doesn't send them again)
let sharedAt = 0;

/** "4.50", "£4.50", "450p" → pence. No decimal point: under 50 is pounds, otherwise pence. */
export function beerRef(c: BeerChoice): BeerRef {
  if (c.kind === 'new') return { id: c.id, name: c.name, brewery: c.brewery, style: c.style, abv: c.abv };
  const b = c.beer;
  // details travel with the id so a beer added offline still resolves
  return { ...(UUID_RE.test(b.id) ? { id: b.id } : {}), name: b.name, brewery: b.brewery, style: b.style, abv: b.abv };
}

interface Form {
  beer: BeerChoice | null;
  rating: number | null;
  measure: string; // a MEASURES key, or 'custom'
  customMl: string;
  serve: Serve | null;
  place: PlaceChoice;
  drunkAt: string;
  price: string;
  note: string;
}

function formFromLog(log: Log, view: View): Form {
  const beer = liveBeer(view.beers, log.beer_id);
  const venue = log.venue_id ? view.venues[log.venue_id] : undefined;
  const m = MEASURES.find((x) => x.ml === log.volume_ml && (!x.serve || x.serve === log.serve));
  return {
    beer: beer ? { kind: 'existing', beer } : null,
    rating: log.rating,
    measure: m?.key ?? 'custom',
    customMl: m ? '' : String(log.volume_ml),
    serve: log.serve,
    place: !venue ? { kind: 'none' } : venue.kind === 'home' ? { kind: 'home' } : { kind: 'venue', venue },
    drunkAt: log.drunk_at,
    price: log.price_pence == null ? '' : (log.price_pence / 100).toFixed(2),
    note: log.note ?? '',
  };
}

export function LogScreen({ editId }: { editId?: string }) {
  const view = useView();
  const me = view.me!;
  const settings = view.settings;
  const editing = editId ? view.logs.find((l) => l.id === editId) : undefined;
  const [lastMeasure, setLastMeasure] = useLocal('last-measure', 'pint');
  const [lastServe, setLastServe] = useLocal<Serve | null>('last-serve', null);

  // opened from a list (#/log?list=…&item=…): start with that beer
  const lists = useApp((s) => s.data.lists);
  const { all: allLists } = useAllLists();
  const { query } = useRoute();
  const [fromList] = useState(() => {
    const listId = query.get('list') ?? '';
    const list = !editId ? (lists[listId] ?? starterList(listId)) : undefined;
    const item = list?.items.find((i) => i.pos === Number(query.get('item')));
    if (!list || !item) return null;
    const have = Object.values(view.beers).find((b) => !b.merged_into && b.beer_key === item.beer_key);
    return { list, beer: have ?? null, start: have ? null : fromListItem(item, list) };
  });
  const startWith: Prefill | null = fromList?.start ?? null;

  const [form, setForm] = useState<Form>(() =>
    editing
      ? formFromLog(editing, view)
      : {
          beer: fromList?.beer ? { kind: 'existing', beer: fromList.beer } : null,
          rating: null,
          measure: lastMeasure,
          customMl: '',
          serve: lastServe,
          place: { kind: 'none' },
          drunkAt: new Date().toISOString(),
          price: '',
          note: '',
        },
  );
  const set = (patch: Partial<Form>) => setForm((f) => ({ ...f, ...patch }));

  // ---- photo
  const [photo, setPhoto] = useState<Compressed | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [rateHelp, setRateHelp] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo.photo) : null), [photo]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const existingRemote = useSignedUrl(!photo && editing && !editing.local_thumb ? editing.photo_path : null);
  const existingPhoto = photo ? null : editing?.local_thumb ?? existingRemote;
  const hasPhoto = !!photo || !!editing?.photo_path;

  /** The camera inside the app on Android (see lib/camera.ts), the camera app elsewhere. */
  function openCamera() {
    if (photoBusy) return;
    if (inAppCamera()) setCamera(true);
    else cameraRef.current?.click();
  }

  async function onPhoto(input: HTMLInputElement | null) {
    const file = input?.files?.[0];
    if (input) input.value = '';
    if (file) await keepPhoto(file);
  }

  async function keepPhoto(file: Blob) {
    setPhotoBusy(true);
    setPhotoError(null);
    try {
      setPhoto(await compressPhoto(file));
    } catch {
      setPhotoError('That photo couldn’t be read. Try taking it with the camera button.');
    } finally {
      setPhotoBusy(false);
    }
  }

  // ---- where am I?
  const [pos, setPos] = useState<Position | null>(null);
  const [loc, setLoc] = useState<LocState>(editId ? 'off' : 'finding');
  const [osmState, setOsmState] = useState<OsmState>('idle');
  const [osm, setOsm] = useState<OsmPlace[]>([]);
  const [osmWhy, setOsmWhy] = useState<string | null>(null);
  const [placeTouched, setPlaceTouched] = useState(!!editId);
  const [auto, setAuto] = useState(false);
  const [placeOpen, setPlaceOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // what the map found around the phone on this screen: shared with the group if a beer is logged at a place
  const foundRef = useRef<Lookup | null>(null);

  async function loadOsm(p: Position) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const hit = cachedOsm(p);
    if (hit) {
      foundRef.current = hit;
      setOsm(hit.places);
      setOsmState('ok');
      return;
    }
    setOsmState('loading');
    try {
      const places = await fetchOsmPlaces(p, ctrl.signal);
      osmCache = { pos: p, at: Date.now(), places };
      foundRef.current = osmCache;
      savePlaceMemory(rememberPlaces(loadPlaceMemory(), places, Date.now()));
      if (!ctrl.signal.aborted) {
        setOsm(places);
        setOsmState('ok');
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      // every map service failed: fall back to places this phone found here before…
      const mine = placesNear(loadPlaceMemory(), p, Date.now());
      setOsm(mine);
      setOsmWhy(e instanceof NoPlacesError ? e.reasons.join(' · ') : null);
      setOsmState('error');
      // …and those the group's lookups found here (that needs our own server, not the map services)
      const shared = await sharedPlacesNear(p, ctrl.signal);
      if (!ctrl.signal.aborted && shared.length) setOsm(mergePlaces(mine, shared));
    }
  }

  useEffect(() => {
    if (editId) return;
    let live = true;
    getPosition()
      .then((p) => {
        if (!live) return;
        setPos(p);
        setLoc('ok');
        void loadOsm(p);
      })
      .catch((e: Error) => live && setLoc(/permission/i.test(e.message) ? 'denied' : 'error'));
    return () => {
      live = false;
      abortRef.current?.abort();
    };
  }, [editId]); // runs once per screen

  const ranked = useMemo(
    () => rankCandidates({ position: pos, osm, venues: Object.values(view.venues), logs: view.logs, userId: me }),
    [pos, osm, view.venues, view.logs, me],
  );

  // A beer from more than a few hours ago (logged the next day, say): where the
  // phone is now says nothing about where it was drunk, so nothing is picked.
  const recent = beerIsRecent(Date.parse(form.drunkAt));
  useEffect(() => {
    if (placeTouched) return;
    if (!recent) {
      if (auto) {
        setForm((f) => ({ ...f, place: { kind: 'none' } }));
        setAuto(false);
      }
      return;
    }
    if (!ranked.selected) return;
    const choice = candidateChoice(ranked.selected);
    setForm((f) => (sameLink(f.place, choice) ? f : { ...f, place: choice }));
    setAuto(true);
  }, [ranked.selected, placeTouched, recent, auto]);

  const placeDistance = useMemo(() => {
    const c = ranked.candidates.find((x) => sameChoice(candidateChoice(x), form.place));
    return c && Number.isFinite(c.distance) ? c.distance : null;
  }, [ranked.candidates, form.place]);

  // ---- what logging this would mean
  const season = settings ? currentSeason(settings, Date.parse(form.drunkAt)) : 'practice';
  const stats = useMemo(
    () =>
      settings
        ? computeStats({
            settings,
            profiles: view.profiles,
            beers: view.beers,
            venues: view.venues,
            logs: editId ? view.logs.filter((l) => l.id !== editId) : view.logs,
            season,
          })
        : null,
    [settings, view, season, editId],
  );

  const measure = MEASURES.find((m) => m.key === form.measure);
  const ml = measure ? measure.ml : Number(form.customMl);
  const mlOk = Number.isInteger(ml) && ml >= 1 && ml <= 5000;
  const pricePence = parsePrice(form.price);
  const priceOk = !Number.isNaN(pricePence);

  const beerId = form.beer?.kind === 'existing' ? liveBeer(view.beers, form.beer.beer.id)?.id ?? form.beer.beer.id : null;
  const ruleBeer = form.beer ? ({ style: choiceStyle(form.beer), abv: choiceAbv(form.beer) } as Beer) : undefined;
  const reason = settings && form.beer ? ruleCheck({ photo_path: hasPhoto ? 'x' : null, volume_ml: mlOk ? ml : 0 }, ruleBeer, settings) : null;
  const outcome = stats && form.beer ? previewLog({ stats, beerId, userId: me, reason, season }) : null;

  // beers the group logged at this place in the last 12 hours
  const nearby = useMemo(() => {
    if (form.place.kind !== 'venue') return [];
    const vid = form.place.venue.id;
    const since = Date.now() - 12 * 3_600_000;
    const seen = new Set<string>();
    const out: Beer[] = [];
    for (const l of view.logs) {
      if (l.venue_id !== vid || Date.parse(l.drunk_at) < since) continue;
      const b = liveBeer(view.beers, l.beer_id);
      if (b && !seen.has(b.id)) {
        seen.add(b.id);
        out.push(b);
      }
    }
    return out;
  }, [form.place, view.logs, view.beers]);

  // ---- save / delete
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const ready = !!form.beer && !!form.rating && mlOk && priceOk && !photoBusy && !!settings;
  const dirty = !editId && (!!form.beer || !!form.rating || !!photo);

  async function save() {
    if (!ready || !form.beer || !form.rating) return;
    setSaving(true);
    setError(null);
    const home = form.place.kind === 'home';
    // a group place typed in by hand goes with its map copy, if the list has one (0004 links them)
    const place = withLink(form.place, ranked.candidates);
    // the phone's position is only kept when it says where the beer was drunk
    const here = choiceIsHere(place, pos, form.drunkAt) ? pos : null;
    const fields: LogFields = {
      beer: beerRef(form.beer),
      venue: venueRef(place, here),
      rating: form.rating,
      volume_ml: ml,
      serve: form.serve,
      drunk_at: form.drunkAt,
      price_pence: pricePence,
      note: form.note.trim() || null,
      lat: home ? null : editing ? editing.lat : here?.lat ?? null,
      lng: home ? null : editing ? editing.lng : here?.lng ?? null,
      accuracy_m: home ? null : editing ? editing.accuracy_m : here ? Math.round(here.accuracy) : null,
    };
    try {
      if (editId) {
        await saveLogEdit(editId, fields, photo ?? undefined);
        toast(navigator.onLine ? 'Saved' : 'Saved: it will upload when you have signal', 'good');
        back('/');
        return;
      }
      const id = uuid();
      await enqueue({
        id,
        userId: me,
        createdAt: new Date().toISOString(),
        payload: { id, ...fields },
        photo: photo?.photo,
        thumb: photo?.thumb,
        attempts: 0,
      });
      setLastMeasure(form.measure === 'custom' ? lastMeasure : form.measure);
      setLastServe(form.serve);
      const found = foundRef.current;
      if (found && found.at !== sharedAt && here) {
        sharedAt = found.at;
        void shareMapPlaces(found.places);
      }
      const tail = navigator.onLine ? '' : ' It will upload when you have signal.';
      if (outcome?.kind === 'group') toast(`Beer #${outcome.number} for the group!${tail}`, 'good', 5000);
      else if (outcome?.kind === 'practice') toast(`Practice beer #${outcome.number} logged.${tail}`, 'good', 4000);
      else if (outcome?.kind === 'personal') toast(`New for you. Logged!${tail}`, 'good');
      else if (outcome?.kind === 'ineligible' && reason) toast(`Logged, but it won’t count (${INELIGIBLE_TEXT[reason]}).${tail}`, 'info', 5000);
      else toast(`Logged.${tail}`, 'good');
      replace(fromList ? `/list/${fromList.list.id}` : '/');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!editId) return;
    const item = getState().outbox.find((o) => o.id === editId);
    try {
      if (item && !item.created) await discardPending(editId);
      else await deleteLog(editId);
      toast('Log deleted', 'info');
      replace('/');
    } catch (e) {
      setConfirmDelete(false);
      setError(errorText(e));
    }
  }

  if (editId && !editing) {
    return (
      <>
        <Topbar title="Edit log" back={() => back('/')} />
        <Banner kind="warn">That log isn’t on this phone any more (it may have been deleted).</Banner>
      </>
    );
  }
  if (editing && editing.user_id !== me) {
    return (
      <>
        <Topbar title="Edit log" back={() => back('/')} />
        <Banner kind="warn">You can only change your own logs.</Banner>
      </>
    );
  }

  const shownPhoto = preview ?? existingPhoto;

  return (
    <>
      <Topbar title={editId ? 'Edit log' : 'Log a beer'}>
        <button className="icon-btn" aria-label="Close" onClick={() => (dirty ? setConfirmLeave(true) : back('/'))}>
          <Icon name="x" />
        </button>
      </Topbar>

      <div className="stack" style={{ gap: 18 }}>
        {/* photo */}
        <section>
          <div className="photo-pick" onClick={openCamera}>
            {shownPhoto ? (
              <img src={shownPhoto} alt="Your beer" />
            ) : (
              <div className="cta">
                <Icon name="camera" />
                {photoBusy ? 'Preparing photo…' : 'Take a photo'}
                {settings?.photo_required && <span className="small">needed for it to count</span>}
              </div>
            )}
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn small" onClick={openCamera} disabled={photoBusy}>
              <Icon name="camera" size={18} /> {shownPhoto ? 'Retake' : 'Camera'}
            </button>
            <button className="btn small" onClick={() => libraryRef.current?.click()} disabled={photoBusy}>
              <Icon name="image" size={18} /> From photos
            </button>
            {photo && (
              <button className="btn small ghost" onClick={() => setPhoto(null)}>
                {editing?.photo_path ? 'Keep the old photo' : 'Remove'}
              </button>
            )}
          </div>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onPhoto(e.currentTarget)} />
          <input ref={libraryRef} type="file" accept="image/*" hidden onChange={(e) => void onPhoto(e.currentTarget)} />
          {camera && (
            <CameraView
              onTaken={(file) => {
                setCamera(false);
                void keepPhoto(file);
              }}
              onCameraApp={() => {
                setCamera(false);
                cameraRef.current?.click();
              }}
              onClose={() => setCamera(false)}
            />
          )}
          {photoError && (
            <div style={{ marginTop: 8 }}>
              <Banner kind="bad">{photoError}</Banner>
            </div>
          )}
        </section>

        {/* beer */}
        <section>
          <h2 style={{ marginBottom: 8 }}>Beer</h2>
          <BeerPicker
            lists={allLists}
            start={startWith}
            value={form.beer}
            onChange={(beer) => set({ beer })}
            beers={view.beers}
            stats={stats}
            me={me}
            nearby={nearby}
          />
          {outcome && (
            <div style={{ marginTop: 10 }}>
              <Banner
                kind={outcome.kind === 'group' || outcome.kind === 'practice' || outcome.kind === 'personal' ? 'good' : outcome.kind === 'ineligible' ? 'warn' : 'info'}
                icon={outcome.kind === 'group' || outcome.kind === 'practice' ? 'star' : undefined}
              >
                {outcome.text}
              </Banner>
            </div>
          )}
        </section>

        {/* rating */}
        <section>
          <div className="spread" style={{ marginBottom: 8 }}>
            <h2>Rating</h2>
            <button className="table-toggle help-btn" onClick={() => setRateHelp(true)}>
              <Icon name="info" size={16} />
              How we rate
            </button>
          </div>
          <div className="rating" role="group" aria-label="Rating out of 10">
            {RATINGS.map((n) => (
              <button key={n} className="rate" aria-pressed={form.rating === n} onClick={() => set({ rating: n })}>
                {n}
              </button>
            ))}
          </div>
          {/* the group's words for the number picked, so a 7 means the same to everyone */}
          <p className="rate-words" aria-live="polite">
            {form.rating ? `${form.rating} – ${ratingWords(form.rating)}` : ''}
          </p>
        </section>

        {/* measure */}
        <section>
          <h2 style={{ marginBottom: 8 }}>Measure</h2>
          <div className="chips" role="group" aria-label="Measure">
            {MEASURES.map((m) => (
              <button
                key={m.key}
                className="chip"
                aria-pressed={form.measure === m.key}
                onClick={() =>
                  set({
                    measure: m.key,
                    serve: m.serve ?? (form.serve === 'can' || form.serve === 'bottle' ? null : form.serve),
                  })
                }
              >
                {m.label}
              </button>
            ))}
            <button className="chip" aria-pressed={form.measure === 'custom'} onClick={() => set({ measure: 'custom' })}>
              Other
            </button>
          </div>
          {form.measure === 'custom' && (
            <label className="field" style={{ marginTop: 8 }}>
              Millilitres
              <input
                className="input"
                inputMode="numeric"
                value={form.customMl}
                onChange={(e) => set({ customMl: e.target.value.replace(/[^0-9]/g, '') })}
                placeholder="e.g. 375"
              />
            </label>
          )}
          <div className="small" style={{ marginTop: 12, marginBottom: 6, color: 'var(--ink-2)' }} id="serve-label">
            Served from (optional)
          </div>
          <div className="chips" role="group" aria-labelledby="serve-label">
            {SERVES.map((s) => (
              <button
                key={s.key}
                className="chip"
                aria-pressed={form.serve === s.key}
                onClick={() => set({ serve: form.serve === s.key ? null : s.key })}
              >
                {s.label}
              </button>
            ))}
          </div>
        </section>

        {/* place */}
        <section>
          <h2 style={{ marginBottom: 8 }}>Where</h2>
          <PlaceRow
            choice={form.place}
            auto={auto && !placeTouched}
            distance={placeDistance}
            loc={loc}
            osm={osmState}
            nearby={ranked.candidates.filter((c) => Number.isFinite(c.distance) && c.distance < 150).length}
            earlier={!recent && !placeTouched}
            onOpen={() => setPlaceOpen(true)}
          />
        </section>

        {/* details */}
        <details className="card" style={{ boxShadow: 'none' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            Time, price and notes{' '}
            <span className="muted small" style={{ fontWeight: 400 }}>
              ({clockTime(form.drunkAt)}
              {pricePence ? ` · ${money(pricePence)}` : ''})
            </span>
          </summary>
          <div className="stack" style={{ marginTop: 12 }}>
            <label className="field">
              When
              <input
                className="input"
                type="datetime-local"
                value={toLocalInputValue(form.drunkAt)}
                max={toLocalInputValue(new Date(Date.now() + 5 * 60_000).toISOString())}
                onChange={(e) => e.target.value && set({ drunkAt: fromLocalInputValue(e.target.value) })}
              />
            </label>
            <label className="field">
              Price (optional)
              <input
                className="input"
                inputMode="decimal"
                placeholder="e.g. 5.20"
                value={form.price}
                onChange={(e) => set({ price: e.target.value })}
              />
              {form.price && (
                <span className="small" style={{ color: priceOk ? 'var(--ink-2)' : 'var(--critical-ink)' }}>
                  {priceOk && pricePence != null ? `= ${money(pricePence)}` : 'That doesn’t look like a price'}
                </span>
              )}
            </label>
            <label className="field">
              Note (optional)
              <textarea className="input" maxLength={500} value={form.note} onChange={(e) => set({ note: e.target.value })} />
            </label>
          </div>
        </details>

        {editId && (
          <button className="btn danger block ghost" onClick={() => setConfirmDelete(true)}>
            <Icon name="trash" size={18} /> Delete this log
          </button>
        )}
      </div>

      <div className="save-bar" style={{ bottom: 'calc(var(--safe-b) + 10px)' }}>
        {error && <Banner kind="bad">{error}</Banner>}
        <button className="btn primary block" style={{ minHeight: 54, fontSize: 17 }} disabled={!ready || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : !form.beer ? 'Pick a beer' : !form.rating ? 'Give it a rating' : !mlOk ? 'Check the measure' : editId ? 'Save changes' : 'Save'}
        </button>
      </div>

      {placeOpen && (
        <PlaceSheet
          value={form.place}
          candidates={ranked.candidates}
          venues={Object.values(view.venues)}
          loc={loc}
          osm={osmState}
          osmWhy={osmWhy}
          remembered={osmState === 'error' && osm.length > 0}
          earlier={!recent}
          customNote={
            phoneIsAt('typed', pos, Date.parse(form.drunkAt))
              ? 'It’s saved at your current location so it shows up next time you’re there.'
              : !pos
                ? 'Your location isn’t known, so it’s saved without one. Search for it by name next time.'
                : 'This beer isn’t from just now, so it’s saved without a location (you may not be there any more). Search for it by name next time.'
          }
          onSearch={(query, signal) => searchPlaces(query, { phone: pos, venues: Object.values(view.venues), logs: view.logs }, signal)}
          onRetry={() => {
            if (pos) void loadOsm(pos);
            else {
              setLoc('finding');
              getPosition()
                .then((p) => {
                  setPos(p);
                  setLoc('ok');
                  void loadOsm(p);
                })
                .catch((e: Error) => setLoc(/permission/i.test(e.message) ? 'denied' : 'error'));
            }
          }}
          onPick={(place) => {
            setPlaceTouched(true);
            set({ place });
          }}
          onClose={() => setPlaceOpen(false)}
        />
      )}
      {rateHelp && <RatingGuide picked={form.rating} onClose={() => setRateHelp(false)} />}
      {confirmDelete && (
        <Confirm
          title="Delete this log?"
          text="It comes off the counts for everyone. This can’t be undone."
          confirm="Delete"
          danger
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
      {confirmLeave && (
        <Confirm
          title="Throw this log away?"
          text="You haven’t saved it."
          confirm="Throw away"
          danger
          onConfirm={() => back('/')}
          onClose={() => setConfirmLeave(false)}
        />
      )}
    </>
  );
}

/** The group's rating scale, all ten, with the number picked so far marked. */
function RatingGuide({ picked, onClose }: { picked: number | null; onClose: () => void }) {
  return (
    <Sheet title="How we rate" onClose={onClose}>
      <p className="muted small" style={{ margin: '0 0 12px' }}>
        The group’s scale, so a 7 means the same to everyone.
      </p>
      <ol className="rate-guide">
        {RATINGS.map((n) => (
          <li key={n} aria-current={picked === n ? 'true' : undefined}>
            <span className="rate-num">{n}</span>
            {ratingWords(n)}
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
