import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { consumeLinkToken } from './app/link-token';
import { consumePairCode, loadPending } from './features/account/pending';
import { loadAccountSession } from './features/account/session';
import { preloadScreensWhenIdle } from './app/lazy';
import { registerServiceWorker } from './app/pwa';
import { startSync } from './sync/runtime';
import { startTheme } from './features/theme/theme';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/forms.css';
import './styles/theme.css';
import './styles/motion.css';

// Light or dark before the first paint: the member's pick, else the system's.
startTheme();
// Strip the group token and any pairing code from the address bar before anything renders.
void consumeLinkToken();
void consumePairCode().finally(() => loadPending());
registerServiceWorker();
// Production only: warm the lazy screens so they open offline even before the worker controls the page.
if (import.meta.env.PROD) preloadScreensWhenIdle();
// Push and pull for the active group. Started here, not in App, so tests that render App stay offline.
// The account session goes with every push (D52), so it is read first.
void loadAccountSession()
  .catch(() => undefined)
  .finally(() => startSync());

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
