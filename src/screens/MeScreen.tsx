import { useState } from 'react';
import { Avatar, Banner, Confirm, Sheet, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { download, logsCsv } from '../lib/csv';
import { int, plural, timeAgo } from '../lib/format';
import { changePassword } from '../lib/session';
import { back } from '../lib/router';
import { setTheme, toast, useApp, useView, type Theme } from '../lib/store';
import { discardPending, errorText, pull, pullLists, retryFailed, signOutEverywhere, updateProfile, updateSettings } from '../lib/sync';
import { addDays, calendarDayKey, localParts } from '../lib/time';
import type { OutboxItem, Settings } from '../lib/types';

const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

/** UTC instant of 00:00 on a calendar day in a time zone. */
export function zonedMidnight(dayKey: string, tz: string): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const p = localParts(new Date(guess), tz);
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - guess;
  return new Date(guess - offset).toISOString();
}

export function MeScreen() {
  const view = useView();
  const email = useApp((s) => s.email);
  const outbox = useApp((s) => s.outbox);
  const theme = useApp((s) => s.theme);
  const me = view.me ? view.profile[view.me] : undefined;
  const [pw, setPw] = useState(false);
  const [signOut, setSignOut] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

  return (
    <>
      <Topbar title="Me" back={() => back('/')} />
      <div className="stack" style={{ gap: 14 }}>
        {me && <ProfileCard key={me.updated_at} />}

        {outbox.length > 0 && <Queue items={outbox} />}

        {view.settings && <Rules key={view.settings.updated_at} settings={view.settings} members={view.profiles.length} />}

        <section className="card stack">
          <h2>Your data</h2>
          <button
            className="btn block"
            onClick={() => download(`beer1000-logs-${new Date().toISOString().slice(0, 10)}.csv`, logsCsv(view))}
            disabled={!view.logs.length}
          >
            <Icon name="download" size={18} /> Download every log (CSV)
          </button>
          <button
            className="btn block"
            disabled={resyncing}
            onClick={async () => {
              setResyncing(true);
              await Promise.all([pull(true), pullLists(true)]);
              setResyncing(false);
              toast('Reloaded from the server', 'good');
            }}
          >
            <Icon name="refresh" size={18} /> {resyncing ? 'Reloading…' : 'Reload everything from the server'}
          </button>
        </section>

        <section className="card stack">
          <h2>Appearance</h2>
          <div className="segmented" role="group" aria-label="Theme">
            {(['system', 'light', 'dark'] as Theme[]).map((t) => (
              <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)}>
                {t === 'system' ? 'Auto' : t === 'light' ? 'Light' : 'Dark'}
              </button>
            ))}
          </div>
        </section>

        <section className="card stack">
          <h2>Put it on your home screen</h2>
          {installed ? (
            <Banner kind="good">Installed. Open it from your home screen.</Banner>
          ) : (
            <div className="small muted stack" style={{ gap: 6 }}>
              <div>
                <strong>iPhone:</strong> open this page in Safari, tap Share, then “Add to Home Screen”.
              </div>
              <div>
                <strong>Android:</strong> in Chrome, tap ⋮ then “Install app” (or “Add to home screen”).
              </div>
              <div>Installed, it opens full screen and works with no signal.</div>
            </div>
          )}
        </section>

        <section className="card stack">
          <h2>Account</h2>
          <div className="small muted">Signed in as {email ?? 'unknown'}</div>
          <button className="btn block" onClick={() => setPw(true)}>
            <Icon name="key" size={18} /> Change password
          </button>
          <button className="btn block danger" onClick={() => setSignOut(true)}>
            <Icon name="logout" size={18} /> Sign out
          </button>
        </section>

        <section className="card small muted">
          Photos are shrunk on your phone before upload, which also strips the hidden location data from them. Logs at “Home” never store
          where home is. Only the members of this group can see anything.
        </section>
      </div>

      {pw && <PasswordSheet onClose={() => setPw(false)} />}
      {signOut && (
        <Confirm
          title="Sign out?"
          text={
            outbox.length
              ? `${plural(outbox.length, 'log')} on this phone hasn’t uploaded yet and will be lost. Get some signal and wait for it first.`
              : 'Your logs are safe on the server. You’ll need your email and password to get back in.'
          }
          confirm={outbox.length ? 'Sign out and lose them' : 'Sign out'}
          danger
          onConfirm={async () => {
            await signOutEverywhere();
          }}
          onClose={() => setSignOut(false)}
        />
      )}
    </>
  );
}

function ProfileCard() {
  const view = useView();
  const me = view.profile[view.me!];
  const [name, setName] = useState(me.display_name);
  const [busy, setBusy] = useState(false);
  const taken = new Set(view.profiles.filter((p) => p.id !== me.id).map((p) => p.colour_slot));

  async function save(n: string, slot: number) {
    setBusy(true);
    try {
      await updateProfile(n.trim(), slot);
      toast('Saved', 'good');
    } catch (e) {
      toast(errorText(e), 'bad', 6000);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <div className="row" style={{ gap: 12 }}>
        <Avatar profile={me} size="lg" />
        <div className="grow">
          <h2>{me.display_name}</h2>
          <div className="small muted">Your name and colour, as everyone sees them</div>
        </div>
      </div>
      <div className="row">
        <input className="input" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} aria-label="Your name" />
        <button className="btn" disabled={busy || !name.trim() || name.trim() === me.display_name} onClick={() => void save(name, me.colour_slot)}>
          Save
        </button>
      </div>
      <div className="chips" role="group" aria-label="Your colour">
        {SLOTS.map((slot) => (
          <button
            key={slot}
            className="chip"
            aria-pressed={me.colour_slot === slot}
            aria-label={`Colour ${slot}${taken.has(slot) ? ' (taken)' : ''}`}
            disabled={busy || taken.has(slot)}
            style={{ opacity: taken.has(slot) ? 0.35 : 1, padding: '6px 10px' }}
            onClick={() => void save(me.display_name, slot)}
          >
            <span className={`swatch slot-${slot}`} style={{ width: 18, height: 18, borderRadius: 9 }} />
          </button>
        ))}
      </div>
    </section>
  );
}

function Queue({ items }: { items: OutboxItem[] }) {
  const view = useView();
  const [discard, setDiscard] = useState<OutboxItem | null>(null);
  const failed = items.filter((i) => i.failed).length;
  return (
    <section className="card stack">
      <div className="spread">
        <h2>Waiting to upload</h2>
        {failed > 0 && (
          <button className="btn small primary" onClick={() => void retryFailed()}>
            Try again
          </button>
        )}
      </div>
      <div className="list">
        {items.map((it) => {
          const p = it.payload;
          const beerName = 'name' in p.beer ? p.beer.name : view.beers[(p.beer as { id: string }).id]?.name ?? 'A beer';
          return (
            <div key={it.id} className="item" style={{ cursor: 'default', alignItems: 'flex-start' }}>
              <Icon name={it.failed ? 'alert' : 'upload'} className={it.failed ? '' : 'good-icon'} />
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                  {it.created ? `Edit: ${beerName}` : beerName}
                </span>
                <span className="small muted" style={{ display: 'block' }}>
                  {timeAgo(p.drunk_at)}
                  {it.attempts ? ` · ${plural(it.attempts, 'try', 'tries')}` : ''}
                </span>
                {it.lastError && (
                  <span className="small" style={{ display: 'block', color: it.failed ? 'var(--critical-ink)' : 'var(--ink-2)' }}>
                    {it.lastError}
                  </span>
                )}
              </span>
              <a className="btn small ghost" href={`#/edit/${it.id}`}>
                Edit
              </a>
              <button className="btn small ghost danger" onClick={() => setDiscard(it)}>
                Discard
              </button>
            </div>
          );
        })}
      </div>
      {discard && (
        <Confirm
          title={discard.created ? 'Discard this edit?' : 'Discard this log?'}
          text={discard.created ? 'The log stays as it was before your edit.' : 'It has never reached the server, so it will be gone for good.'}
          confirm="Discard"
          danger
          onConfirm={async () => {
            await discardPending(discard.id);
            setDiscard(null);
          }}
          onClose={() => setDiscard(null)}
        />
      )}
    </section>
  );
}

function Rules({ settings, members }: { settings: Settings; members: number }) {
  const locked = Date.now() >= Date.parse(settings.starts_at);
  const tz = settings.timezone;
  const startKey = calendarDayKey(new Date(settings.starts_at), tz);
  const lastKey = addDays(calendarDayKey(new Date(settings.ends_at), tz), -1);
  const [f, setF] = useState({
    challenge_name: settings.challenge_name,
    target: String(settings.target),
    start: startKey,
    last: lastKey,
    count_cider: settings.count_cider,
    count_alcohol_free: settings.count_alcohol_free,
    photo_required: settings.photo_required,
    min_volume_ml: settings.min_volume_ml,
    max_members: String(settings.max_members),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));

  if (locked) {
    return (
      <section className="card stack">
        <h2>Rules</h2>
        <Banner kind="info" icon="key">
          Locked: the challenge has started.
        </Banner>
        <dl className="kv">
          <dt>Target</dt>
          <dd>{int(settings.target)} different beers</dd>
          <dt>Runs</dt>
          <dd>
            {startKey} to {lastKey}
          </dd>
          <dt>Photo needed</dt>
          <dd>{settings.photo_required ? 'Yes' : 'No'}</dd>
          <dt>Cider and perry</dt>
          <dd>{settings.count_cider ? 'Count' : 'Don’t count'}</dd>
          <dt>Alcohol-free</dt>
          <dd>{settings.count_alcohol_free ? 'Counts' : 'Doesn’t count'}</dd>
          <dt>Smallest measure</dt>
          <dd>{settings.min_volume_ml ? `${settings.min_volume_ml} ml` : 'Anything, tasters included'}</dd>
          <dt>Members</dt>
          <dd>
            {members} of {settings.max_members}
          </dd>
        </dl>
      </section>
    );
  }

  const target = Number(f.target);
  const maxMembers = Number(f.max_members);
  const valid = f.challenge_name.trim() && Number.isInteger(target) && target > 0 && f.start < f.last && Number.isInteger(maxMembers) && maxMembers >= members;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateSettings({
        challenge_name: f.challenge_name.trim(),
        target,
        starts_at: zonedMidnight(f.start, tz),
        ends_at: zonedMidnight(addDays(f.last, 1), tz),
        count_cider: f.count_cider,
        count_alcohol_free: f.count_alcohol_free,
        photo_required: f.photo_required,
        min_volume_ml: f.min_volume_ml,
        max_members: maxMembers,
      });
      toast('Rules saved for everyone', 'good');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h2>Rules</h2>
      <div className="small muted">Anyone can change these until the start. Then they lock for good, so agree them first.</div>
      <label className="field">
        Name
        <input className="input" value={f.challenge_name} maxLength={40} onChange={(e) => set({ challenge_name: e.target.value })} />
      </label>
      <label className="field">
        Target (different beers)
        <input className="input" inputMode="numeric" value={f.target} onChange={(e) => set({ target: e.target.value.replace(/\D/g, '') })} />
      </label>
      <div className="row">
        <label className="field grow">
          First day
          <input className="input" type="date" value={f.start} onChange={(e) => e.target.value && set({ start: e.target.value })} />
        </label>
        <label className="field grow">
          Last day
          <input className="input" type="date" value={f.last} onChange={(e) => e.target.value && set({ last: e.target.value })} />
        </label>
      </div>
      <label className="toggle">
        <span>A photo is needed for a beer to count</span>
        <input type="checkbox" checked={f.photo_required} onChange={(e) => set({ photo_required: e.target.checked })} />
      </label>
      <label className="toggle">
        <span>Cider and perry count</span>
        <input type="checkbox" checked={f.count_cider} onChange={(e) => set({ count_cider: e.target.checked })} />
      </label>
      <label className="toggle">
        <span>Alcohol-free (0.5% or less) counts</span>
        <input type="checkbox" checked={f.count_alcohol_free} onChange={(e) => set({ count_alcohol_free: e.target.checked })} />
      </label>
      <label className="field">
        Smallest measure that counts
        <select className="input" value={f.min_volume_ml} onChange={(e) => set({ min_volume_ml: Number(e.target.value) })}>
          <option value={0}>Anything, tasters included</option>
          <option value={189}>A third or more</option>
          <option value={284}>A half or more</option>
        </select>
      </label>
      <label className="field">
        Most people who can join
        <input className="input" inputMode="numeric" value={f.max_members} onChange={(e) => set({ max_members: e.target.value.replace(/\D/g, '') })} />
      </label>
      {error && <Banner kind="bad">{error}</Banner>}
      <button className="btn primary block" disabled={!valid || busy} onClick={() => void save()}>
        {busy ? 'Saving…' : 'Save rules'}
      </button>
    </section>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Change password" onClose={onClose}>
      <div className="stack">
        <input className="input" type="password" autoComplete="new-password" placeholder="New password (8+ characters)" value={a} onChange={(e) => setA(e.target.value)} />
        <input className="input" type="password" autoComplete="new-password" placeholder="Same again" value={b} onChange={(e) => setB(e.target.value)} />
        {error && <Banner kind="bad">{error}</Banner>}
        <button
          className="btn primary block"
          disabled={busy || a.length < 8 || a !== b}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await changePassword(a);
              toast('Password changed', 'good');
              onClose();
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Saving…' : a && b && a !== b ? 'They don’t match' : 'Change password'}
        </button>
      </div>
    </Sheet>
  );
}
