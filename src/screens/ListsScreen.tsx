// Beer lists: festival programmes, tap lists and shop shelves the group
// pastes in, to see what's new to the group and log straight from them.
// Reading works offline (lists sync with everything else); making or
// changing a list needs signal.
import { useDeferredValue, useMemo, useState } from 'react';
import { beerTag, TagBadge, type BeerTag } from '../components/BeerPicker';
import { Banner, Confirm, Empty, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { beerLine, int, plural, shortDate } from '../lib/format';
import { breweryNames } from '../lib/fuzzy';
import { useOnline, useStats } from '../lib/hooks';
import { listToText, matchItems, MAX_ITEMS, MAX_TEXT, parseList, type Order } from '../lib/lists';
import { beerKey, normText } from '../lib/normalize';
import { back, go, replace } from '../lib/router';
import type { Stats } from '../lib/stats';
import { toast, useApp, type View } from '../lib/store';
import { deleteList, errorText, saveList } from '../lib/sync';
import type { Beer, ListItem } from '../lib/types';
import { uuid } from '../lib/uuid';

interface Row {
  item: ListItem;
  tag: BeerTag;
  /** the group's beer, when it has this one */
  beer: Beer | null;
  /** a group beer that's probably this one, typed differently */
  maybe: Beer | null;
}

function rowsOf(items: ListItem[], view: View, stats: Stats | null): Row[] {
  const matches = matchItems(items, Object.values(view.beers));
  return items.map((item, i) => {
    const { beer, maybe } = matches[i];
    return { item, beer, maybe, tag: beerTag(stats, beer?.id ?? null, view.me) };
  });
}

function counts(rows: Row[]) {
  return {
    fresh: rows.filter((r) => r.tag === 'new').length,
    mine: rows.filter((r) => r.tag === 'mine').length,
    group: rows.filter((r) => r.tag === 'group').length,
  };
}

function SwitchedOff() {
  return (
    <Banner kind="info">
      Lists aren’t switched on yet: the database needs a one-off update (see “Beer lists” in the README). Until then, lists
      can’t be saved or shared.
    </Banner>
  );
}

// ------------------------------------------------------------------ all lists

export function ListsScreen() {
  const lists = useApp((s) => s.data.lists);
  const off = useApp((s) => s.data.listsOff);
  const { view, stats } = useStats();
  const sorted = useMemo(() => Object.values(lists).sort((a, b) => b.updated_at.localeCompare(a.updated_at)), [lists]);
  const summaries = useMemo(() => new Map(sorted.map((l) => [l.id, counts(rowsOf(l.items, view, stats))])), [sorted, view, stats]);

  return (
    <>
      <Topbar title="Lists" back={() => back('/beers')}>
        {!off && (
          <a className="btn small primary" href="#/lists/new">
            <Icon name="plus" size={18} /> New list
          </a>
        )}
      </Topbar>
      {off && <SwitchedOff />}
      {!off && sorted.length === 0 && (
        <div className="card">
          <Empty icon="list" title="No lists yet">
            Paste in a beer festival’s programme, a pub’s tap list or a bottle shop’s shelf, and see at a glance what’s new
            to the group. Lists are shared with everyone in the group.
          </Empty>
        </div>
      )}
      {sorted.length > 0 && (
        <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
          {sorted.map((l) => {
            const c = summaries.get(l.id)!;
            return (
              <a key={l.id} className="item" href={`#/list/${l.id}`}>
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="ellipsis" style={{ display: 'block', fontWeight: 700 }}>
                    {l.name}
                  </span>
                  <span className="small muted" style={{ display: 'block' }}>
                    {plural(l.item_count, 'beer')} · {int(c.fresh)} new to the group
                    {c.mine > 0 && ` · ${int(c.mine)} you’ve had`}
                  </span>
                  <span className="tiny muted" style={{ display: 'block' }}>
                    {view.profile[l.created_by ?? '']?.display_name ?? 'Someone'} · {shortDate(l.created_at, view.settings?.timezone)}
                  </span>
                </span>
                <Icon name="chevronRight" />
              </a>
            );
          })}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ one list

type Filter = 'new' | 'notMine' | 'all';

export function ListScreen({ id }: { id: string }) {
  const list = useApp((s) => s.data.lists[id]);
  const { view, stats } = useStats();
  const [filter, setFilter] = useState<Filter>('new');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(100);
  const rows = useMemo(() => (list ? rowsOf(list.items, view, stats) : []), [list, view, stats]);
  const c = counts(rows);

  if (!list) {
    return (
      <>
        <Topbar title="List" back={() => back('/lists')} />
        <div className="card">
          <Empty icon="list" title="This list isn’t here">
            It may have been deleted. <a href="#/lists">See all lists</a>
          </Empty>
        </div>
      </>
    );
  }

  const words = normText(query).split(' ').filter(Boolean);
  const shownRows = rows.filter((r) => {
    if (filter === 'new' && r.tag !== 'new') return false;
    if (filter === 'notMine' && r.tag === 'mine') return false;
    const hay = normText(`${r.item.name} ${r.item.brewery} ${r.item.style ?? ''}`);
    return words.every((w) => hay.includes(w));
  });
  const who = (uid: string | null) => view.profile[uid ?? '']?.display_name ?? 'someone';

  return (
    <>
      <Topbar title={list.name} back={() => back('/lists')}>
        <a className="btn small" href={`#/list/${list.id}/edit`}>
          <Icon name="edit" size={18} /> Edit
        </a>
      </Topbar>
      {list.note && <p style={{ margin: '0 2px 8px' }}>{list.note}</p>}
      <p className="small muted" style={{ margin: '0 2px 10px' }}>
        {plural(list.item_count, 'beer')} · {int(c.fresh)} new to the group · {int(c.mine)} you’ve had
      </p>
      <input
        className="input"
        type="search"
        placeholder="Search this list…"
        aria-label="Search this list"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="chips" style={{ margin: '10px 0' }} role="group" aria-label="Show">
        {(
          [
            ['new', `New (${int(c.fresh)})`],
            ['notMine', `New to me (${int(rows.length - c.mine)})`],
            ['all', `All (${int(rows.length)})`],
          ] as Array<[Filter, string]>
        ).map(([k, label]) => (
          <button key={k} className="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>
      {shownRows.length === 0 ? (
        <div className="card">
          <Empty icon="checkCircle" title={query ? 'Nothing matches' : filter === 'new' ? 'The group has had them all' : 'Nothing here'} />
        </div>
      ) : (
        <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
          {shownRows.slice(0, shown).map((r) => (
            <button key={r.item.pos} className="item" onClick={() => go(`/log?list=${list.id}&item=${r.item.pos}`)}>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                  {r.item.name}
                </span>
                <span className="small muted ellipsis" style={{ display: 'block' }}>
                  {beerLine(r.item.brewery, r.item.style, r.item.abv)}
                </span>
                {r.maybe && (
                  <span className="small ellipsis" style={{ display: 'block', color: 'var(--ink-2)' }}>
                    Maybe the group’s “{r.maybe.name}” ({r.maybe.brewery})
                  </span>
                )}
              </span>
              <TagBadge tag={r.tag} />
            </button>
          ))}
          {shownRows.length > shown && (
            <button className="btn ghost block" onClick={() => setShown(shown + 200)}>
              Show more
            </button>
          )}
        </div>
      )}
      <p className="tiny muted" style={{ margin: '12px 2px' }}>
        Added by {who(list.created_by)} on {shortDate(list.created_at, view.settings?.timezone)}
        {list.updated_by && list.updated_at !== list.created_at && `, changed by ${who(list.updated_by)}`}. Tap a beer to log it.
      </p>
    </>
  );
}

// ------------------------------------------------------------------ new / edit

export function ListEditScreen({ id }: { id?: string }) {
  const existing = useApp((s) => (id ? s.data.lists[id] : undefined));
  const off = useApp((s) => s.data.listsOff);
  const online = useOnline();
  const { view, stats } = useStats();
  // the id is made once, so a save retried after a dropped signal can't make two lists
  const [listId] = useState(() => existing?.id ?? uuid());
  const [name, setName] = useState(existing?.name ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [text, setText] = useState(() => (existing ? listToText(existing.items) : ''));
  const [brewery, setBrewery] = useState('');
  const [order, setOrder] = useState<'auto' | Order>('auto');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const known = useMemo(() => breweryNames(Object.values(view.beers)), [view.beers]);
  const lazyText = useDeferredValue(text);
  const parsed = useMemo(
    () => parseList(lazyText, { brewery, order: order === 'auto' ? undefined : order, knownBreweries: known }),
    [lazyText, brewery, order, known],
  );
  const preview = useMemo(
    () =>
      rowsOf(
        parsed.beers.map((b, pos) => ({ ...b, pos, beer_key: beerKey(b.brewery, b.name) })),
        view,
        stats,
      ),
    [parsed, view, stats],
  );
  const c = counts(preview);
  const ready = !!name.trim() && parsed.beers.length > 0 && !saving && !off;

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const list = await saveList({
        id: listId,
        name: name.trim(),
        note: note.trim() || null,
        items: parsed.beers.map(({ name, brewery, style, abv }) => ({ name, brewery, style, abv })),
      });
      toast(`Saved “${list.name}”: ${plural(list.item_count, 'beer')}`, 'good');
      replace(`/list/${list.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    try {
      await deleteList(listId);
      toast('List deleted', 'info');
      replace('/lists');
    } catch (e) {
      setConfirmDelete(false);
      setError(errorText(e));
    }
  }

  if (id && !existing) {
    return (
      <>
        <Topbar title="Edit list" back={() => back('/lists')} />
        <div className="card">
          <Empty icon="list" title="This list isn’t here">
            It may have been deleted. <a href="#/lists">See all lists</a>
          </Empty>
        </div>
      </>
    );
  }

  return (
    <>
      <Topbar title={existing ? 'Edit list' : 'New list'} back={() => back(existing ? `/list/${existing.id}` : '/lists')} />
      <div className="stack">
        {off && <SwitchedOff />}
        <label className="field">
          Name
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Leeds Beer Festival" maxLength={80} />
        </label>
        <label className="field">
          Note (optional)
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Cask bar is upstairs" maxLength={500} />
        </label>
        <label className="field">
          The beers
          <textarea
            className="input"
            rows={9}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'Thornbridge – Jaipur – IPA – 5.9%\nKirkstall, Three Swords, 4.5%\nNeck Oil (Beavertown) 4.3%'}
            style={{ fontFamily: 'inherit', resize: 'vertical' }}
            autoCapitalize="off"
            spellCheck={false}
          />
        </label>
        <p className="small muted" style={{ margin: 0 }}>
          One beer per line, brewery and beer, with the style and ABV if you have them. Or copy a spreadsheet’s columns (with
          a header row) and paste them in. Headings, prices and sizes are left out.
        </p>
        <details className="card" style={{ boxShadow: 'none' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>If the beers look wrong below</summary>
          <div className="stack" style={{ marginTop: 10 }}>
            <label className="field">
              Every beer is from one brewery (optional)
              <input className="input" value={brewery} onChange={(e) => setBrewery(e.target.value)} placeholder="e.g. Thornbridge" list="list-breweries" />
              <datalist id="list-breweries">
                {known.slice(0, 300).map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
            <label className="field">
              Each line starts with
              <select className="input" value={order} onChange={(e) => setOrder(e.target.value as 'auto' | Order)}>
                <option value="auto">{parsed.order === 'beer-first' ? 'Worked out: the beer' : 'Worked out: the brewery'}</option>
                <option value="brewery-first">The brewery</option>
                <option value="beer-first">The beer</option>
              </select>
            </label>
          </div>
        </details>

        {text.trim() && (
          <div className="stack" style={{ gap: 8 }}>
            <div aria-live="polite">
              <strong>{plural(parsed.beers.length, 'beer')}</strong>
              {parsed.beers.length > 0 && <span className="muted"> · {int(c.fresh)} new to the group</span>}
              {parsed.repeats > 0 && <div className="small muted">{plural(parsed.repeats, 'repeat')} left out.</div>}
              {parsed.headings.length > 0 && (
                <div className="small muted">
                  Left out as headings: {parsed.headings.slice(0, 6).join(', ')}
                  {parsed.headings.length > 6 && ` and ${int(parsed.headings.length - 6)} more`}.
                </div>
              )}
            </div>
            {parsed.noBrewery.length > 0 && (
              <Banner kind="warn">
                {plural(parsed.noBrewery.length, 'line')} {parsed.noBrewery.length === 1 ? 'has' : 'have'} no brewery and will be
                left out:{' '}
                {parsed.noBrewery
                  .slice(0, 5)
                  .map((b) => `“${b.name}” (line ${b.line})`)
                  .join(', ')}
                {parsed.noBrewery.length > 5 && ` and ${int(parsed.noBrewery.length - 5)} more`}. Put the brewery on those
                lines, or fill in “Every beer is from one brewery”.
              </Banner>
            )}
            {parsed.tooLong.length > 0 && (
              <Banner kind="warn">
                {plural(parsed.tooLong.length, 'line')} {parsed.tooLong.length === 1 ? 'is' : 'are'} too long to be a beer and
                will be left out: {parsed.tooLong.slice(0, 5).map((b) => `line ${b.line}`).join(', ')}
                {parsed.tooLong.length > 5 && ` and ${int(parsed.tooLong.length - 5)} more`}. A beer’s name and brewery can each be
                up to {int(MAX_TEXT)} characters.
              </Banner>
            )}
            {parsed.overLimit > 0 && (
              <Banner kind="warn">
                A list holds up to {int(MAX_ITEMS)} beers: the last {int(parsed.overLimit)} are left out.
              </Banner>
            )}
            {preview.length > 0 && (
              <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }} aria-label="Preview">
                {preview.slice(0, 40).map((r) => (
                  <div key={r.item.pos} className="item">
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                        {r.item.name}
                      </span>
                      <span className="small muted ellipsis" style={{ display: 'block' }}>
                        {beerLine(r.item.brewery, r.item.style, r.item.abv)}
                      </span>
                    </span>
                    <TagBadge tag={r.tag} />
                  </div>
                ))}
                {preview.length > 40 && <div className="small muted item">…and {int(preview.length - 40)} more</div>}
              </div>
            )}
          </div>
        )}

        {error && <Banner kind="bad">{error}</Banner>}
        {!online && <Banner kind="warn">No signal: saving a list needs the internet.</Banner>}
        <button className="btn primary block" disabled={!ready || !online} onClick={() => void save()}>
          {saving ? 'Saving…' : parsed.beers.length ? `Save list (${plural(parsed.beers.length, 'beer')})` : 'Save list'}
        </button>
        {existing && (
          <button className="btn danger ghost block" onClick={() => setConfirmDelete(true)} disabled={!online}>
            <Icon name="trash" size={18} /> Delete list
          </button>
        )}
      </div>
      {confirmDelete && existing && (
        <Confirm
          title="Delete this list?"
          text="It goes for everyone in the group. Beers you’ve logged from it stay logged."
          confirm="Delete"
          danger
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}
