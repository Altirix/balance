import { Navigate, Outlet } from 'react-router-dom';
import { useGroupSession } from '../group/session';

/**
 * Layout route for group screens. No group on this device goes to Landing.
 * A group without a chosen member goes to "Who are you". Reads IndexedDB, so it
 * renders nothing for the first moment.
 */
export function RequireMember() {
  const session = useGroupSession();
  switch (session.status) {
    case 'loading':
      return null;
    case 'none':
      return <Navigate to="/" replace />;
    case 'no-member':
      return <Navigate to="/who" replace />;
    case 'ready':
      return <Outlet />;
  }
}
