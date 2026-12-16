import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/os/ErrorBoundary.tsx';
import './index.css';

const RELOAD_GUARD_KEY = 'coolzz_sw_recover_once_v1';

async function clearAppCachesAndReload(): Promise<void> {
  try {
    if (sessionStorage.getItem(RELOAD_GUARD_KEY) === '1') return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
    if ('serviceWorker' in navigator && window.location.hostname !== 'appassets.lernos.local') {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    window.location.reload();
  } catch {
    // ignore recovery failure
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void clearAppCachesAndReload();
  });

  if ('serviceWorker' in navigator && window.location.hostname !== 'appassets.lernos.local') {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js', {scope: '/'})
        .then((reg) => reg.update().catch(() => undefined))
        .catch(() => undefined);
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

