import { groupAuth } from '../../api/client';
import { useGroupSession } from '../../group/session';
import { t } from '../../i18n';
import { useIsDemoGroup } from '../demo/state';
import { scanMaxPhotos, sentToOf } from './run';
import { useScanLimits } from './status';

/** The server's LLM as this group can use it: `limits` is null where it cannot. */
export function useServerReader() {
  const demo = useIsDemoGroup();
  const scanLimits = useScanLimits();
  const limits = demo ? null : scanLimits;
  return {
    limits,
    serverMax: limits === null ? 1 : scanMaxPhotos(limits),
    sentTo: limits === null ? null : sentToOf(limits),
    note: demo && scanLimits !== null ? t.demo.refused.serverReader : null,
  };
}

export function useScanAuth() {
  const session = useGroupSession();
  return session.status === 'ready' ? groupAuth(session.group) : null;
}
