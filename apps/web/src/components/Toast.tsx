import { useEffect, useState } from 'react';
import { useArrivalNotice } from './useArrivalNotice';

/** How long a toast stays on screen. */
export const TOAST_MS = 5000;

/**
 * A short "done" message ("The category Surf was deleted.") that floats above the tab bar and goes
 * after a few seconds. It never takes room in the page, so nothing under it moves. The live region
 * is always there, so a screen reader reads each new message out.
 */
export function Toast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (message === null) return;
    const timer = setTimeout(onDone, TOAST_MS);
    return () => clearTimeout(timer);
  }, [message, onDone]);
  return (
    <div className="toast-region" role="status">
      {message === null ? null : <p className="toast notice notice--success">{message}</p>}
    </div>
  );
}

/**
 * The toast of a screen: the notice it was opened with (`state.notice`, shown once), then any
 * message the screen shows itself. `clear` hides it.
 */
export function useToast(): {
  message: string | null;
  show: (message: string) => void;
  clear: () => void;
} {
  const arrived = useArrivalNotice();
  const [shown, setShown] = useState({
    message: arrived?.notice ?? null,
    arrival: arrived?.key ?? null,
  });
  if (arrived !== null && arrived.key !== shown.arrival) {
    setShown({ message: arrived.notice, arrival: arrived.key });
  }
  const [set] = useState(() => (message: string | null) => setShown((s) => ({ ...s, message })));
  return { message: shown.message, show: set, clear: () => set(null) };
}
