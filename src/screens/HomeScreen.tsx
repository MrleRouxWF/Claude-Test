import { useState } from 'react';
import { Avatar, Banner, Empty, SyncDot, Topbar } from '../components/common';
import { Icon } from '../components/Icon';
import { LogCard } from '../components/LogCard';
import { dec1, int, longDate, pints, pintsText, plural } from '../lib/format';
import { useNow, useStats } from '../lib/hooks';
import type { Stats } from '../lib/stats';
import { useApp } from '../lib/store';
import { syncNow } from '../lib/sync';
import { beerDayKey, weekStart } from '../lib/time';
import type { Settings } from '../lib/types';

export function HomeScreen() {
  const { view, stats } = useStats();
  const now = useNow(60_000);
  const [shown, setShown] = useState(25);
  const sync = useApp((s) => s.sync);
  const s = view.settings;

  return (
    <>
      <Topbar title={s?.challenge_name ?? 'Beer 1000'}>
        <SyncDot />
        <button className="icon-btn" aria-label="Sync now" onClick={() => void syncNow()}>
          <Icon name="refresh" />
        </button>
        <a className="icon-btn me-btn" href="#/me" aria-label="Me">
          <Avatar profile={view.me ? view.profile[view.me] : undefined} size="sm" />
        </a>
      </Topbar>

      {!s ? (
        <div className="card">
          {sync.offline ? (
            <Banner kind="warn" icon="cloudOff">
              No signal, and this phone hasn’t loaded the group’s data yet. It will once you’re online.
            </Banner>
          ) : sync.error ? (
            <Banner kind="bad">{sync.error}</Banner>
          ) : (
            <span className="muted">Loading the group’s logs…</span>
          )}
        </div>
      ) : (
        stats && <Hero stats={stats} settings={s} now={now} />
      )}

      {view.failedCount > 0 && (
        <a href="#/me" style={{ textDecoration: 'none', color: 'inherit', display: 'block', marginTop: 14 }}>
          <Banner kind="bad">
            {plural(view.failedCount, 'log')} couldn’t upload. Tap to fix.
          </Banner>
        </a>
      )}
      {view.pendingCount > 0 && (
        <div style={{ marginTop: 14 }}>
          <Banner kind="info" icon={sync.offline ? 'cloudOff' : 'upload'}>
            {plural(view.pendingCount, 'log')} waiting to upload{sync.offline ? ' (no signal)' : ''}. They’re safe on this phone.
          </Banner>
        </div>
      )}

      {stats && stats.people.length > 0 && (
        <>
          <div className="section-title">
            <h2>Leaderboard</h2>
            <span className="small muted">Finds: beers you brought to the group first</span>
          </div>
          <div className="card list" style={{ paddingTop: 4, paddingBottom: 4 }}>
            {stats.people.map((p, i) => (
              <a key={p.profile.id} className="item" href={`#/person/${p.profile.id}`}>
                <span className="muted num" style={{ width: 16, textAlign: 'right' }}>
                  {i + 1}
                </span>
                <Avatar profile={p.profile} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="ellipsis" style={{ display: 'block', fontWeight: 600 }}>
                    {p.profile.display_name}
                    {p.profile.id === view.me ? ' (you)' : ''}
                  </span>
                  <span className="small muted">
                    {int(p.uniques)} different · {pintsText(p.pints)}
                  </span>
                </span>
                <span className="score score-cap">
                  <span style={{ fontSize: 22 }}>{int(p.firstFinds)}</span>
                  <span className="cap">{p.firstFinds === 1 ? 'find' : 'finds'}</span>
                </span>
              </a>
            ))}
          </div>
        </>
      )}

      <div className="section-title">
        <h2>Latest</h2>
        {view.logs.length > 0 && <span className="small muted">{plural(view.logs.length, 'log')} in total</span>}
      </div>
      {view.logs.length === 0 ? (
        <div className="card">
          <Empty title="Nothing logged yet">
            Tap <strong>+</strong> to log your first beer.
          </Empty>
        </div>
      ) : (
        <div className="card list" style={{ paddingTop: 2, paddingBottom: 2 }}>
          {view.logs.slice(0, shown).map((l) => (
            <LogCard key={l.id} log={l} view={view} stats={stats} now={now} />
          ))}
          {view.logs.length > shown && (
            <button className="btn ghost block" onClick={() => setShown(shown + 50)}>
              Show more
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Hero({ stats, settings, now }: { stats: Stats; settings: Settings; now: number }) {
  const today = beerDayKey(new Date(now), settings.timezone);
  const thisWeek = weekStart(today);
  let newToday = 0;
  let newWeek = 0;
  for (const e of stats.firstFind.values()) {
    if (e.dayKey === today) newToday++;
    if (e.dayKey >= thisWeek) newWeek++;
  }

  if (stats.season === 'practice') {
    const days = Math.max(0, Math.ceil((Date.parse(settings.starts_at) - now) / 86_400_000));
    return (
      <section className="card">
        <div className="hero-label">Practice run · the count starts {longDate(settings.starts_at, settings.timezone)}</div>
        <div className="row" style={{ alignItems: 'baseline', gap: 10, marginTop: 6 }}>
          <span className="hero-figure">{int(stats.groupUniques)}</span>
          <span className="hero-of">{stats.groupUniques === 1 ? 'practice beer' : 'practice beers'}</span>
        </div>
        <p className="small muted" style={{ margin: '8px 0 0' }}>
          {days > 0 ? `${plural(days, 'day')} to go. ` : ''}Practice logs stay in your history but don’t count toward the{' '}
          {int(settings.target)}.
        </p>
        <div className="tiles">
          <Tile label="New today" value={int(newToday)} />
          <Tile label="New this week" value={int(newWeek)} />
          <Tile label="Pints’ worth" value={pints(stats.enriched.reduce((sum, e) => sum + e.pints, 0))} />
        </div>
      </section>
    );
  }

  const pace = stats.pace!;
  const pct = Math.min(100, (pace.uniques / pace.target) * 100);
  const expectedPct = Math.min(100, (pace.expectedNow / pace.target) * 100);
  const ahead = Math.round(pace.ahead);
  const done = pace.uniques >= pace.target;
  return (
    <section className="card">
      <div className="spread">
        <span className="hero-label">Different beers between you</span>
        {done ? (
          <span className="status good">
            <Icon name="trophy" /> Target reached
          </span>
        ) : ahead >= 0 ? (
          <span className="status good">
            <Icon name="trendUp" /> {int(ahead)} ahead of pace
          </span>
        ) : (
          <span className="status bad">
            <Icon name="trendDown" /> {int(-ahead)} behind pace
          </span>
        )}
      </div>
      <div className="row" style={{ alignItems: 'baseline', gap: 10, marginTop: 6 }}>
        <span className="hero-figure">{int(pace.uniques)}</span>
        <span className="hero-of">of {int(pace.target)}</span>
      </div>
      <div
        className="meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={pace.target}
        aria-valuenow={pace.uniques}
        aria-label={`${pace.uniques} of ${pace.target}; on pace would be ${Math.round(pace.expectedNow)}`}
      >
        <div className="fill" style={{ width: `${pct}%` }} />
        {!pace.finished && <div className="mark" style={{ left: `${expectedPct}%` }} title="Where you’d be on an even pace" />}
      </div>
      <div className="spread small muted">
        <span>
          Day {int(Math.min(Math.floor(pace.elapsedDays) + 1, pace.totalDays))} of {int(pace.totalDays)}
        </span>
        <span>On pace: {int(Math.round(pace.expectedNow))}</span>
      </div>
      <div className="tiles">
        <Tile label="New today" value={int(newToday)} />
        <Tile label="This week" value={int(newWeek)} />
        <Tile
          label={done ? 'Projected' : 'Needed a day'}
          value={done ? int(pace.projected) : dec1(pace.neededPerDay)}
          sub={done ? 'by year end' : `now ${dec1(pace.ratePerDay)}/day`}
        />
      </div>
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="tile">
      <div className="label">{label}</div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}
