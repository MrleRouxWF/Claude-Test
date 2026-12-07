// Offline support. A new version waits until someone taps "Reload", so a
// half-filled log is never thrown away by an automatic refresh.
import { registerSW } from 'virtual:pwa-register';
import { setState } from './store';

let update: ((reloadPage?: boolean) => Promise<void>) | null = null;

export function startPwa() {
  update = registerSW({
    onNeedRefresh() {
      setState({ updateReady: true });
    },
    onRegisteredSW(_url, registration) {
      if (registration) setInterval(() => void registration.update(), 60 * 60_000);
    },
  });
}

export function applyUpdate() {
  if (update) void update(true);
  else window.location.reload();
}
