import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from '../app/router';

/** A notice and the history entry it arrived with. */
export interface Arrival {
  key: string;
  notice: string;
}

/**
 * The "saved" or "deleted" notice a screen was opened with (`state.notice`), also when it arrives
 * on a screen that is already open (a save that returns to the same page). It shows once: the
 * notice is dropped from the history entry, so leaving and coming back does not show it again.
 */
export function useArrivalNotice(): Arrival | null {
  const location = useLocation();
  const navigate = useNavigate();
  const arrived = (location.state as { notice?: string } | null)?.notice;
  const now = arrived === undefined ? null : { key: location.key, notice: arrived };
  const [last, setLast] = useState(now);
  if (now !== null && last?.key !== now.key) setLast(now);
  const drop = arrived !== undefined;
  useEffect(() => {
    if (drop) void navigate(location.pathname + location.search, { replace: true });
  }, [drop, location.pathname, location.search, navigate]);
  return now ?? last;
}
