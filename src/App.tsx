import { useEffect } from 'react';
import { Icon, type IconName } from './components/Icon';
import { Toasts } from './components/common';
import { applyUpdate } from './lib/pwa';
import { useRoute } from './lib/router';
import { useApp } from './lib/store';
import { AuthScreen, NotConfigured } from './screens/AuthScreen';
import { BeerScreen } from './screens/BeerScreen';
import { BeersScreen } from './screens/BeersScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ListEditScreen, ListScreen, ListsScreen } from './screens/ListsScreen';
import { LogScreen } from './screens/LogScreen';
import { MapScreen } from './screens/MapScreen';
import { MeScreen } from './screens/MeScreen';
import { PersonScreen } from './screens/PersonScreen';
import { PlaceScreen } from './screens/PlaceScreen';
import { StatsScreen } from './screens/StatsScreen';

function useTheme() {
  const theme = useApp((s) => s.theme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', theme);
    const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0b0b' : '#f9f9f9');
  }, [theme]);
}

export function App() {
  const phase = useApp((s) => s.phase);
  useTheme();
  return (
    <>
      {phase === 'loading' && <div className="center-page" aria-busy="true" />}
      {phase === 'unconfigured' && <NotConfigured />}
      {phase === 'signedOut' && <AuthScreen />}
      {phase === 'ready' && <Shell />}
      <Toasts />
    </>
  );
}

const TABS: Array<{ path: string; label: string; icon: IconName }> = [
  { path: '/', label: 'Home', icon: 'home' },
  { path: '/beers', label: 'Beers', icon: 'list' },
  { path: '/log', label: 'Log', icon: 'plus' },
  { path: '/map', label: 'Map', icon: 'map' },
  { path: '/stats', label: 'Stats', icon: 'chart' },
];

function Shell() {
  const route = useRoute();
  const updateReady = useApp((s) => s.updateReady);
  const [first, id, sub] = route.parts;
  const fullScreen = first === 'log' || first === 'edit';

  let screen;
  switch (first) {
    case undefined:
      screen = <HomeScreen />;
      break;
    case 'log':
      screen = <LogScreen key="new" />;
      break;
    case 'edit':
      screen = <LogScreen key={id} editId={id} />;
      break;
    case 'beers':
      screen = <BeersScreen />;
      break;
    case 'beer':
      screen = <BeerScreen key={id} id={id} />;
      break;
    case 'lists':
      screen = id === 'new' ? <ListEditScreen key="new" /> : <ListsScreen />;
      break;
    case 'list':
      screen = sub === 'edit' ? <ListEditScreen key={`edit-${id}`} id={id} /> : <ListScreen key={id} id={id} />;
      break;
    case 'place':
      screen = <PlaceScreen key={id} id={id} />;
      break;
    case 'person':
      screen = <PersonScreen key={id} id={id} />;
      break;
    case 'stats':
      screen = <StatsScreen />;
      break;
    case 'map':
      screen = <MapScreen />;
      break;
    case 'me':
      screen = <MeScreen />;
      break;
    default:
      screen = <HomeScreen />;
  }

  // Me has no tab: it opens from the button at the top of Home
  const active = ['beer', 'lists', 'list'].includes(first) ? '/beers' : first === 'place' || first === 'person' ? '/stats' : `/${first ?? ''}`;
  return (
    <>
      {/* the map tab fills the screen, so dragging moves the map and never the page */}
      <main className={first === 'map' ? 'app fill' : 'app'} style={fullScreen ? { paddingBottom: 'calc(var(--safe-b) + 24px)' } : undefined}>
        {updateReady && (
          <div className="banner info" style={{ marginBottom: 10 }}>
            <Icon name="refresh" />
            <div className="grow">A new version of the app is ready.</div>
            <button className="btn small primary" onClick={applyUpdate}>
              Reload
            </button>
          </div>
        )}
        {screen}
      </main>
      {!fullScreen && (
        <nav className="nav" aria-label="Main">
          <div className="nav-inner">
            {TABS.map((t) =>
              t.path === '/log' ? (
                <a key={t.path} href="#/log" className="log-btn" aria-label="Log a beer">
                  <Icon name="plus" />
                </a>
              ) : (
                <a key={t.path} href={`#${t.path}`} aria-current={active === t.path ? 'page' : undefined}>
                  <Icon name={t.icon} />
                  {t.label}
                </a>
              ),
            )}
          </div>
        </nav>
      )}
    </>
  );
}
