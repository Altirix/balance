import { useEffect, useState } from 'react';
import { createBrowserRouter, RouterProvider, type RouterProviderProps } from 'react-router-dom';
import { watchLinkToken } from './link-token';
import { watchOnline } from '../state/sync-status';
import { ErrorBoundary } from './ErrorBoundary';
import { routes } from './routes';

type Router = RouterProviderProps['router'];

/** Root component. Pass a router in tests (memory router); the browser router is the default. */
export function App({ router }: { router?: Router }) {
  const [browserRouter] = useState<Router | undefined>(() =>
    router ? undefined : createBrowserRouter(routes),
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
