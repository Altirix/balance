import { useSyncExternalStore } from 'react';
import { RouterProvider, type Router } from './router';
import { ErrorBoundary } from './ErrorBoundary';
import { watchOnline } from '../state/sync-status';

/** Follows the browser's online and offline events while the app is mounted. */
const followOnline = () => watchOnline();
const nothing = () => null;

/** Root component: the router (the browser's in main.tsx, a memory router in tests). */
export function App({ router }: { router: Router }) {
  useSyncExternalStore(followOnline, nothing, nothing);
  return (
    <ErrorBoundary>
      <RouterProvider router={router} />
    </ErrorBoundary>
  );
}
