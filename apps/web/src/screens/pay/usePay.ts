import { useEffect, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { loadEvents, loadOutbox } from '../../group/local';

/**
 * After the member opens a payment app, ask "Mark as paid?" when this page is visible again,
 * and move focus to the question.
 */
export function useAskOnReturn(
  opened: boolean,
  asking: boolean,
  setAsking: (asking: boolean) => void,
  promptRef: RefObject<HTMLHeadingElement | null>,
) {
  useEffect(() => {
    if (!opened) return;
    const back = () => {
      if (document.visibilityState === 'visible') setAsking(true);
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [opened, setAsking]);

  useEffect(() => {
    if (asking) promptRef.current?.focus();
  }, [asking, promptRef]);
}

/**
 * The group's log, to tell who last changed the payee's payment details (security review T2).
 * Undefined while the log is read; the payment options wait for it, so the notice is never missed.
 */
export function useHandleHistory(groupId: string) {
  return useLiveQuery(
    async () => {
      const [events, outbox] = await Promise.all([loadEvents(groupId), loadOutbox(groupId)]);
      return { events, outbox };
    },
    [groupId],
    undefined,
  );
}
