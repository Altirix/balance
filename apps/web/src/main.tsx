import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { consumeLinkToken } from './app/link-token';
import { preloadScreensWhenIdle } from './app/lazy';
import { registerServiceWorker } from './app/pwa';
import { startSync } from './sync/runtime';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/forms.css';
import './styles/theme.css';

// Strip the group token from the address bar before anything renders.
void consumeLinkToken();
registerServiceWorker();
// Production only: warm the lazy screens so they open offline even before the worker controls the page.
if (import.meta.env.PROD) preloadScreensWhenIdle();
// Push and pull for the active group. Started here, not in App, so tests that render App stay offline.
startSync();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
