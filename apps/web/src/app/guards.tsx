import { Navigate, Outlet } from 'react-router-dom';
import { useDeletedNotice } from '../group/deleted';
import { useGroupSession } from '../group/session';

/**
 * Layout route for group screens. No group on this device goes to Landing.
 * A group without a chosen member goes to "Who are you". Reads IndexedDB, so it
 * renders nothing for the first moment.
 */
export function RequireMember() {
  const session = useGroupSession();
  // A group deleted while open (D27, O3) vanishes from the device: say so instead of a blank start.
  const deleted = useDeletedNotice();
  switch (session.status) {
    case 'loading':
      return null;
    case 'none':
      if (deleted === undefined) return null;
      return <Navigate to={deleted ? '/deleted' : '/'} replace />;
    case 'no-member':
      return <Navigate to="/who" replace />;
    case 'ready':
      return <Outlet />;
  }
}
