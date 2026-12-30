import { useEffect, useMemo, useRef, useState } from 'react';
import { readBarcode } from '../lib/barcode';
import { inAppCamera } from '../lib/camera';
import { beerLine } from '../lib/format';
import { breweryNames, checkDuplicates, searchBeers } from '../lib/fuzzy';
import { styleFromName } from '../lib/lists';
import { beerKey } from '../lib/normalize';
import { lookupBarcode, OffError, rememberBarcode, searchOff, type FoundBeer } from '../lib/off';
import { parseAbv } from '../lib/parse';
import { isStarter } from '../lib/starter';
import type { Stats } from '../lib/stats';
import { ALL_STYLES, STYLE_FAMILIES, styleLabel } from '../lib/styles';
import type { Beer, BeerList, ListItem } from '../lib/types';
import { uuid } from '../lib/uuid';
import { CameraView } from './CameraView';
import { Banner } from './common';
import { Icon } from './Icon';

export type BeerChoice =
  | { kind: 'existing'; beer: Beer }
  | { kind: 'new'; id: string; name: string; brewery: string; style: string | null; abv: number | null };

export const choiceName = (c: BeerChoice) => (c.kind === 'existing' ? c.beer.name : c.name);
export const choiceBrewery = (c: BeerChoice) => (c.kind === 'existing' ? c.beer.brewery : c.brewery);
export const choiceStyle = (c: BeerChoice) => (c.kind === 'existing' ? c.beer.style : c.style);
export const choiceAbv = (c: BeerChoice) => (c.kind === 'existing' ? c.beer.abv : c.abv);

export type BeerTag = 'new' | 'mine' | 'group';

export function beerTag(stats: Stats | null, beerId: string | null, me: string | null): BeerTag {
  if (!stats || !beerId || !stats.firstFind.has(beerId)) return 'new';
  return stats.enriched.some((e) => e.eligible && e.beer.id === beerId && e.log.user_id === me) ? 'mine' : 'group';
}

export function TagBadge({ tag }: { tag: BeerTag }) {
  if (tag === 'new') return <span className="badge new">New</span>;
  return <span className="badge">{tag === 'mine' ? 'You’ve had it' : 'Group has it'}</span>;
}

/** What the new-beer form starts with: typed text, a beer from a list, or one found on Open Food Facts. */
export interface Prefill {
  name: string;
  brewery?: string;
  style?: string | null;
  abv?: number | null;
  /** barcode it came from, remembered on this phone once the beer is used */
  code?: string | null;
  /** a line saying where the details came from */
  source?: string;
  warning?: string;
  /**
   * The details came from Open Food Facts or a list, not from what the person
   * typed: a group beer that's spelt a little differently is then most likely
   * the same beer ("Jaipur IPA 500ml" is Jaipur), so the form leads with it.
   */
  readOut?: boolean;
}

function fromOff(b: FoundBeer, source: string): Prefill {
  return {
    name: b.name,
    brewery: b.brewery,
    style: b.style && ALL_STYLES.includes(b.style) ? b.style : null,
    abv: b.abv,
    code: b.code,
    source: b.brewery ? `${source}. Check it against the can or pump clip.` : source,
    warning: b.notDrink ? 'Open Food Facts doesn’t file this barcode under drinks. Check it’s the right product.' : undefined,
    readOut: true,
  };
}

export function fromListItem(item: ListItem, list: BeerList): Prefill {
  return {
    name: item.name,
    brewery: item.brewery,
    style: item.style && ALL_STYLES.includes(item.style) ? item.style : null,
    abv: item.abv,
    source: isStarter(list)
      ? `From the starter list “${list.name}”: check it against the pump clip or can.`
      : `From the list “${list.name}”`,
    readOut: true,
  };
}

type OffSearch = { query: string; state: 'loading' | 'done' | 'error'; results: FoundBeer[]; error?: string };
type Scan = { state: 'reading' | 'looking' | 'error'; message?: string };

interface Props {
  value: BeerChoice | null;
  onChange: (c: BeerChoice | null) => void;
  beers: Record<string, Beer>;
  stats: Stats | null;
  me: string | null;
  /** beers the group logged recently at the chosen place */
  nearby: Beer[];
  /** the group's beer lists, searched too */
  lists?: BeerList[];
  /** open the new-beer form with these details (a beer picked from a list) */
  start?: Prefill | null;
}

export function BeerPicker({ value, onChange, beers, stats, me, nearby, lists = [], start = null }: Props) {
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState<Prefill | null>(start);
  const [off, setOff] = useState<OffSearch | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  const searchAbort = useRef<AbortController | null>(null);
  const scanAbort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      searchAbort.current?.abort();
      scanAbort.current?.abort();
    },
    [],
  );

  const all = useMemo(() => Object.values(beers), [beers]);
  const hits = useMemo(() => searchBeers(all, query, 8), [all, query]);
  const offHere = off && off.query === query.trim() ? off : null;
  // a beer found on Open Food Facts that the group already has is that beer, not a new one
  const byKey = useMemo(() => {
    const m = new Map<string, Beer>();
    for (const b of all) if (!b.merged_into) m.set(b.beer_key || beerKey(b.brewery, b.name), b);
    return m;
  }, [all]);
  const known = (b: FoundBeer) => byKey.get(beerKey(b.brewery, b.name)) ?? null;
  // beers on the group's lists that the group hasn't had (those are in `hits` already)
  const listBeers = useMemo(() => {
    const out = new Map<string, { beer: Beer; item: ListItem; list: BeerList }>();
    for (const list of lists) {
      for (const item of list.items) {
        if (byKey.has(item.beer_key) || out.has(item.beer_key)) continue;
        const beer = { ...item, id: `list:${list.id}:${item.pos}`, merged_into: null } as unknown as Beer;
        out.set(item.beer_key, { beer, item, list });
      }
    }
    return out;
  }, [byKey, lists]);
  const listHits = useMemo(() => {
    if (!query.trim() || !listBeers.size) return [];
    const byId = new Map([...listBeers.values()].map((x) => [x.beer.id, x]));
    return searchBeers([...listBeers.values()].map((x) => x.beer), query, 5).map((h) => byId.get(h.beer.id)!);
  }, [listBeers, query]);

  async function searchOpenFoodFacts() {
    const q = query.trim();
    searchAbort.current?.abort();
    const ctrl = (searchAbort.current = new AbortController());
    setOff({ query: q, state: 'loading', results: [] });
    try {
      const results = await searchOff(q, ctrl.signal);
      if (!ctrl.signal.aborted) setOff({ query: q, state: 'done', results: results.slice(0, 12) });
    } catch (e) {
      if (!ctrl.signal.aborted) setOff({ query: q, state: 'error', results: [], error: e instanceof OffError ? e.message : 'Couldn’t search Open Food Facts.' });
    }
  }

  function chooseFound(found: FoundBeer, source: string) {
    const existing = known(found);
    if (existing) {
      if (found.code) rememberBarcode(found.code, { name: existing.name, brewery: existing.brewery, style: existing.style, abv: existing.abv });
      onChange({ kind: 'existing', beer: existing });
    } else setAdding(fromOff(found, source));
  }

  async function onScan(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (file) await scanPhoto(file);
  }

  async function scanPhoto(file: Blob) {
    scanAbort.current?.abort();
    const ctrl = (scanAbort.current = new AbortController());
    const signal = ctrl.signal;
    setScan({ state: 'reading' });
    let code: string | null;
    try {
      code = await readBarcode(file);
    } catch {
      code = null;
    }
    if (signal.aborted) return;
    if (!code) {
      setScan({ state: 'error', message: 'Couldn’t read a barcode in that photo. Get close, with the barcode flat and sharp, and try again.' });
      return;
    }
    setScan({ state: 'looking' });
    try {
      const found = await lookupBarcode(code, signal);
      if (signal.aborted) return;
      setScan(null);
      if (found) chooseFound(found, `From Open Food Facts · barcode ${code}`);
      else setAdding({ name: '', code, source: `Barcode ${code} isn’t on Open Food Facts yet. Type the beer in and this phone will remember it.` });
    } catch (e) {
      if (signal.aborted) return;
      setScan({
        state: 'error',
        message: `${e instanceof OffError ? e.message : 'Couldn’t look up that barcode.'} You can still add the beer yourself (barcode ${code}).`,
      });
    }
  }

  if (value) {
    const id = value.kind === 'existing' ? value.beer.id : null;
    return (
      <div className="picked">
        <Icon name="glass" />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis" style={{ fontWeight: 700 }}>
            {choiceName(value)}
          </div>
          <div className="small muted ellipsis">{beerLine(choiceBrewery(value), choiceStyle(value), choiceAbv(value))}</div>
        </div>
        <TagBadge tag={beerTag(stats, id, me)} />
        <button
          className="btn small"
          onClick={() => {
            setQuery(choiceName(value));
            onChange(null);
          }}
        >
          Change
        </button>
      </div>
    );
  }

  if (adding) {
    return (
      <AddBeer
        // a scan finishing while the form is open starts it afresh
        key={[adding.code, adding.name, adding.brewery].join('|')}
        initial={adding}
        beers={all}
        onCancel={() => setAdding(null)}
        onUse={(c) => {
          if (adding.code && c.kind === 'new') rememberBarcode(adding.code, { name: c.name, brewery: c.brewery, style: c.style, abv: c.abv });
          if (adding.code && c.kind === 'existing') {
            rememberBarcode(adding.code, { name: c.beer.name, brewery: c.beer.brewery, style: c.beer.style, abv: c.beer.abv });
          }
          setAdding(null);
          onChange(c);
        }}
      />
    );
  }

  const pick = (beer: Beer) => onChange({ kind: 'existing', beer });

  return (
    <div>
      <div className="row" style={{ position: 'relative' }}>
        <input
          className="input"
          type="search"
          placeholder="Search beers or brewery…"
          aria-label="Search beers"
          autoCorrect="off"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="btn" aria-label="Scan a barcode" title="Scan a barcode" onClick={() => (inAppCamera() ? setCamera(true) : scanRef.current?.click())} disabled={scan?.state === 'reading' || scan?.state === 'looking'}>
          <Icon name="barcode" />
        </button>
        <input ref={scanRef} data-barcode type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onScan(e.currentTarget)} />
        {camera && (
          <CameraView
            hint="Get close, with the barcode flat and sharp."
            onTaken={(file) => {
              setCamera(false);
              void scanPhoto(file);
            }}
            onCameraApp={() => {
              setCamera(false);
              scanRef.current?.click();
            }}
            onClose={() => setCamera(false)}
          />
        )}
      </div>
      {scan && (
        <div style={{ marginTop: 8 }}>
          {scan.state === 'error' ? (
            <Banner kind="warn">
              <div>{scan.message}</div>
              <button className="btn small" style={{ marginTop: 8 }} onClick={() => setScan(null)}>
                OK
              </button>
            </Banner>
          ) : (
            <Banner kind="info" icon="barcode">
              {scan.state === 'reading' ? 'Reading the barcode…' : 'Looking it up on Open Food Facts…'}
            </Banner>
          )}
        </div>
      )}
      {!query && nearby.length > 0 && (
        <>
          <div className="small muted" style={{ margin: '10px 2px 6px' }}>
            Logged here recently
          </div>
          <div className="results list">
            {nearby.slice(0, 6).map((b) => (
              <BeerRow key={b.id} beer={b} tag={beerTag(stats, b.id, me)} onPick={() => pick(b)} />
            ))}
          </div>
        </>
      )}
      {query.trim() && (
        <div className="results list">
          {hits.map((h) => (
            <BeerRow key={h.beer.id} beer={h.beer} tag={beerTag(stats, h.beer.id, me)} onPick={() => pick(h.beer)} />
          ))}
          {listHits.length > 0 && (
            <div className="small muted" style={{ padding: '10px 12px 2px' }}>
              On lists
            </div>
          )}
          {listHits.map(({ item, list }) => (
            <button key={item.beer_key} className="item" onClick={() => setAdding(fromListItem(item, list))}>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                  {item.name}
                </span>
                <span className="small muted ellipsis" style={{ display: 'block' }}>
                  {beerLine(item.brewery, item.style, item.abv)} · {list.name}
                </span>
              </span>
              <TagBadge tag="new" />
            </button>
          ))}
          {!offHere && (
            <button className="item" onClick={() => void searchOpenFoodFacts()}>
              <span className="thumb" style={{ width: 36, height: 36 }}>
                <Icon name="search" />
              </span>
              <span className="grow">
                Search Open Food Facts for <strong>“{query.trim()}”</strong>
              </span>
            </button>
          )}
          {offHere?.state === 'loading' && (
            <div className="item small muted" role="status">
              Searching Open Food Facts…
            </div>
          )}
          {offHere?.state === 'error' && (
            <div style={{ padding: '8px 12px' }}>
              <Banner kind="warn">
                <div>{offHere.error}</div>
                <button className="btn small" style={{ marginTop: 8 }} onClick={() => void searchOpenFoodFacts()}>
                  Try again
                </button>
              </Banner>
            </div>
          )}
          {offHere?.state === 'done' && (
            <>
              <div className="small muted" style={{ padding: '10px 12px 2px' }}>
                {offHere.results.length ? 'On Open Food Facts' : 'Nothing on Open Food Facts for that.'}
              </div>
              {offHere.results.map((b) => {
                const existing = known(b);
                return (
                  <button key={`${b.brewery}|${b.name}`} className="item" onClick={() => chooseFound(b, 'From Open Food Facts')}>
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                        {existing?.name ?? b.name}
                      </span>
                      <span className="small muted ellipsis" style={{ display: 'block' }}>
                        {existing ? beerLine(existing.brewery, existing.style, existing.abv) : beerLine(b.brewery, b.style, b.abv)}
                      </span>
                    </span>
                    <TagBadge tag={existing ? beerTag(stats, existing.id, me) : 'new'} />
                  </button>
                );
              })}
            </>
          )}
          <button className="item" onClick={() => setAdding({ name: query })}>
            <span className="thumb" style={{ width: 36, height: 36 }}>
              <Icon name="plus" />
            </span>
            <span className="grow">
              Add <strong>“{query.trim()}”</strong> as a new beer
            </span>
          </button>
        </div>
      )}
      {!query.trim() && (
        <button className="btn small ghost" style={{ marginTop: 6 }} onClick={() => setAdding({ name: '' })}>
          <Icon name="plus" size={18} /> Add a new beer
        </button>
      )}
    </div>
  );
}

function BeerRow({ beer, tag, onPick }: { beer: Beer; tag: BeerTag; onPick: () => void }) {
  return (
    <button className="item" onClick={onPick}>
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
          {beer.name}
        </span>
        <span className="small muted ellipsis" style={{ display: 'block' }}>
          {beerLine(beer.brewery, beer.style, beer.abv)}
        </span>
      </span>
      <TagBadge tag={tag} />
    </button>
  );
}

export function StyleSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Style">
      <option value="">Style (optional)</option>
      {STYLE_FAMILIES.map((f) => (
        <optgroup key={f.family} label={f.family}>
          {f.styles.map((s) => (
            <option key={s} value={s}>
              {styleLabel(s)}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

function AddBeer({
  initial,
  beers,
  onUse,
  onCancel,
}: {
  initial: Prefill;
  beers: Beer[];
  onUse: (c: BeerChoice) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial.name.trim());
  const [brewery, setBrewery] = useState(initial.brewery ?? '');
  const [chosenStyle, setChosenStyle] = useState<string | null>(initial.style ?? null);
  // Until a style is picked, the name's own (“Double Chocolate Stout”) fills it in.
  const style = chosenStyle ?? styleFromName(name) ?? '';
  const [abvText, setAbvText] = useState(initial.abv == null ? '' : String(initial.abv));
  const breweries = useMemo(() => breweryNames(beers), [beers]);
  const dup = useMemo(
    () => (name.trim() && brewery.trim() ? checkDuplicates(beers, name, brewery) : { exact: null, similar: [] }),
    [beers, name, brewery],
  );
  const abv = parseAbv(abvText);
  const abvBad = Number.isNaN(abv);
  const ready = name.trim() && brewery.trim() && !abvBad && !dup.exact;
  // A near match to details read off a scan or a list is most likely the same
  // beer, so the best match is the main button and a new beer the second
  // choice: one hurried tap in a pub shouldn't add a duplicate. Typed details
  // keep the new beer as the main button (the person passed over the group's
  // beers while typing).
  const leadWithMatch = !!initial.readOut && !dup.exact && dup.similar.length > 0;

  return (
    <div className="card stack" style={{ boxShadow: 'none' }}>
      <div className="spread">
        <h3>New beer</h3>
        <button className="btn small ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {initial.source && (
        <p className="small muted" style={{ margin: 0 }}>
          {initial.source}
        </p>
      )}
      {initial.warning && <Banner kind="warn">{initial.warning}</Banner>}
      <label className="field">
        Beer name
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="words" />
      </label>
      <label className="field">
        Brewery
        <input
          className="input"
          value={brewery}
          onChange={(e) => setBrewery(e.target.value)}
          list="brewery-list"
          autoCapitalize="words"
        />
        <datalist id="brewery-list">
          {breweries.slice(0, 300).map((b) => (
            <option key={b} value={b} />
          ))}
        </datalist>
      </label>
      <div className="row">
        <div className="grow">
          <StyleSelect value={style} onChange={setChosenStyle} />
        </div>
        <input
          className="input"
          style={{ width: 96 }}
          inputMode="decimal"
          placeholder="ABV %"
          aria-label="ABV %"
          value={abvText}
          onChange={(e) => setAbvText(e.target.value)}
        />
      </div>
      {abvBad && <Banner kind="bad">ABV should be a number like 4.5</Banner>}
      {dup.exact && (
        <Banner kind="info">
          <div>
            The group already has it as <strong>{dup.exact.name}</strong> ({dup.exact.brewery}).
          </div>
          <button className="btn small primary" style={{ marginTop: 8 }} onClick={() => onUse({ kind: 'existing', beer: dup.exact! })}>
            Use that one
          </button>
        </Banner>
      )}
      {!dup.exact && dup.similar.length > 0 && (
        <Banner kind="warn">
          <div>Is it one of these? Duplicates inflate the count and get merged later.</div>
          <div className="stack" style={{ gap: 6, marginTop: 8 }}>
            {dup.similar.map((b, i) => (
              <button
                key={b.id}
                className={leadWithMatch && i === 0 ? 'btn small primary' : 'btn small'}
                style={{ justifyContent: 'flex-start' }}
                onClick={() => onUse({ kind: 'existing', beer: b })}
              >
                {b.name} · {b.brewery}
              </button>
            ))}
          </div>
        </Banner>
      )}
      <button
        className={leadWithMatch ? 'btn block' : 'btn primary block'}
        disabled={!ready}
        onClick={() =>
          onUse({
            kind: 'new',
            id: uuid(),
            name: name.trim(),
            brewery: brewery.trim(),
            style: style || null,
            abv: abv == null || Number.isNaN(abv) ? null : abv,
          })
        }
      >
        {dup.similar.length && !dup.exact ? 'No, it’s a different beer' : 'Use this beer'}
      </button>
    </div>
  );
}
