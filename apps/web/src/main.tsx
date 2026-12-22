// First, so every stylesheet the app imports can override a text role.
import './styles/text.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { inBackground } from './app/background';
import { consumeLinkToken, watchLinkToken } from './app/link-token';
import { consumePairCode, loadPending } from './features/account/pending';
import { loadAccountSession } from './features/account/session';
import { preloadScreensWhenIdle, screensReady } from './app/lazy';
import { registerServiceWorker, watchDatabaseVersion } from './app/pwa';
import { createBrowserRouter } from './app/router';
import { showFirstScreen } from './app/screen-move';
import { routes } from './app/routes';
import { startSync } from './sync/runtime';
import { startPush, watchNotificationTaps } from './features/push';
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
inBackground(consumeLinkToken());
consumePairCode();
inBackground(loadPending());
registerServiceWorker();
// Another tab that runs a newer build may upgrade the database: then this tab offers the reload.
watchDatabaseVersion();
// Production only: warm the lazy screens so they open offline even before the worker controls the page.
if (import.meta.env.PROD) preloadScreensWhenIdle();
// Push and pull for the active group. Started here, not in App, so tests that render App stay offline.
// The account session goes with every push (D52), so it is read first.
inBackground(
  loadAccountSession()
    .catch(() => undefined)
    .finally(() => {
      startSync();
      startPush();
    }),
);

const router = createBrowserRouter(routes, { ready: screensReady });
// The pill follows the browser's online state.
// A group link opened while the app runs: show the join screen again.
watchLinkToken(() => inBackground(router.navigate('/g', { replace: true })));
watchNotificationTaps((path) => inBackground(router.navigate(path)));

// index.html holds the root, empty, then the boot screen over it until the first screen is whole.
const root = document.body.firstElementChild;
if (root?.id !== 'root') throw new Error('Missing #root element');

const app = createRoot(root);
inBackground(
  showFirstScreen(
    router.firstScreenReady(),
    () =>
      app.render(
        <StrictMode>
          <App router={router} />
        </StrictMode>,
      ),
    root.nextElementSibling,
  ),
);
