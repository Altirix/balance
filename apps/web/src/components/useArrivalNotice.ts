import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * The "saved" or "deleted" notice a screen was opened with (`state.notice`). It shows once: the
 * notice is dropped from the history entry, so leaving and coming back does not show it again.
 */
export function useArrivalNotice(): string | null {
  const location = useLocation();
  const navigate = useNavigate();
  const arrived = (location.state as { notice?: string } | null)?.notice;
  const [notice] = useState(arrived ?? null);
  const drop = arrived !== undefined;
  useEffect(() => {
    if (drop) void navigate(location.pathname + location.search, { replace: true });
  }, [drop, location.pathname, location.search, navigate]);
  return notice;
}
