import { useEffect, useState } from 'react';
import { createBrowserRouter, RouterProvider, type Router } from './router';
import { watchLinkToken } from './link-token';
import { watchOnline } from '../state/sync-status';
import { ErrorBoundary } from './ErrorBoundary';
import { routes } from './routes';
import { screensReady } from './lazy';

/** Root component. Pass a router in tests (memory router); the browser router is the default. */
export function App({ router }: { router?: Router }) {
  const [browserRouter] = useState<Router | undefined>(() =>
    router ? undefined : createBrowserRouter(routes, { ready: screensReady }),
  );

  useEffect(() => watchOnline(), []);

  const active = router ?? browserRouter;

  // A group link opened while the app runs: show the join screen again.
  useEffect(() => watchLinkToken(() => void active?.navigate('/g', { replace: true })), [active]);
  return active ? (
    <ErrorBoundary>
      <RouterProvider router={active} />
    </ErrorBoundary>
  ) : null;
}
