import { useLiveQuery } from '../../db/live';
import { loadEvents, loadOutbox } from '../../group/local';
import { lastHandleChange, type HandleChange } from './model';

/**
 * The last change of the payee's payment details, from the log and the outbox (security review
 * T2): null when nobody ever changed them, undefined while the log loads.
 */
export function useHandleChange(groupId: string, payeeId: string): HandleChange | null | undefined {
  return useLiveQuery(async () => {
    const [events, outbox] = await Promise.all([loadEvents(groupId), loadOutbox(groupId)]);
    return lastHandleChange(events, outbox, payeeId);
  }, [groupId, payeeId]);
}
