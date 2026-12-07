import { useMemo, useState } from 'react';
import { beerLine } from '../lib/format';
import { breweryNames, checkDuplicates, searchBeers } from '../lib/fuzzy';
import { beerKey } from '../lib/normalize';
import { parseAbv } from '../lib/parse';
import { isStarter } from '../lib/starter';
import type { Stats } from '../lib/stats';
import { ALL_STYLES, STYLE_FAMILIES } from '../lib/styles';
import type { Beer, BeerList, ListItem } from '../lib/types';
import { uuid } from '../lib/uuid';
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

/** What the new-beer form starts with: typed text, or a beer from one of the group's lists. */
export interface Prefill {
  name: string;
  brewery?: string;
  style?: string | null;
  abv?: number | null;
  /** a line saying where the details came from */
  source?: string;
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
  };
}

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

  const all = useMemo(() => Object.values(beers), [beers]);
  const hits = useMemo(() => searchBeers(all, query, 8), [all, query]);
  // beers on the group's lists that the group hasn't had (those are in `hits` already)
  const listBeers = useMemo(() => {
    const have = new Set(all.filter((b) => !b.merged_into).map((b) => b.beer_key || beerKey(b.brewery, b.name)));
    const out = new Map<string, { beer: Beer; item: ListItem; list: BeerList }>();
    for (const list of lists) {
      for (const item of list.items) {
        if (have.has(item.beer_key) || out.has(item.beer_key)) continue;
        const beer = { ...item, id: `list:${list.id}:${item.pos}`, merged_into: null } as unknown as Beer;
        out.set(item.beer_key, { beer, item, list });
      }
    }
    return out;
  }, [all, lists]);
  const listHits = useMemo(() => {
    if (!query.trim() || !listBeers.size) return [];
    const byId = new Map([...listBeers.values()].map((x) => [x.beer.id, x]));
    return searchBeers([...listBeers.values()].map((x) => x.beer), query, 5).map((h) => byId.get(h.beer.id)!);
  }, [listBeers, query]);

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
        key={[adding.name, adding.brewery].join('|')}
        initial={adding}
        beers={all}
        onCancel={() => setAdding(null)}
        onUse={(c) => {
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
      </div>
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
      {query && (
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
      {!query && (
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
              {s}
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
  const [style, setStyle] = useState(initial.style ?? '');
  const [abvText, setAbvText] = useState(initial.abv == null ? '' : String(initial.abv));
  const breweries = useMemo(() => breweryNames(beers), [beers]);
  const dup = useMemo(
    () => (name.trim() && brewery.trim() ? checkDuplicates(beers, name, brewery) : { exact: null, similar: [] }),
    [beers, name, brewery],
  );
  const abv = parseAbv(abvText);
  const abvBad = Number.isNaN(abv);
  const ready = name.trim() && brewery.trim() && !abvBad && !dup.exact;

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
          <StyleSelect value={style} onChange={setStyle} />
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
            {dup.similar.map((b) => (
              <button key={b.id} className="btn small" style={{ justifyContent: 'flex-start' }} onClick={() => onUse({ kind: 'existing', beer: b })}>
                {b.name} · {b.brewery}
              </button>
            ))}
          </div>
        </Banner>
      )}
      <button
        className="btn primary block"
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
