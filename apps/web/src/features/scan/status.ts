import { useEffect, useState } from 'react';
import type { ScanStatusResponse } from '@balance/schema';
import { getScanStatus } from '../../api/scan';
import { syncInputs } from '../../state/sync-status';
import type { ScanLimits } from './run';

/** The answer of this session. Only a real answer is kept: no answer is asked again later. */
let cached: Promise<ScanStatusResponse | null> | null = null;

/**
 * Reads `GET /v1/scan/status` once for each session of the page and keeps the answer. No answer
 * (offline, an error) gives null and is not kept. Never throws: the scan button just stays hidden.
 */
export function loadScanStatus(
  fetcher: (signal?: AbortSignal) => Promise<ScanStatusResponse> = getScanStatus,
): Promise<ScanStatusResponse | null> {
  if (cached !== null) return cached;
  const pending = fetcher()
    .then((answer): ScanStatusResponse | null => answer)
    .catch((): null => null)
    .then((answer) => {
      if (answer === null && cached === pending) cached = null;
      return answer;
    });
  cached = pending;
  return pending;
}

/** Forget the kept answer. For tests. */
export function resetScanStatus(): void {
  cached = null;
}

/** The limits when the scan is on, else null. */
export function limitsOf(status: ScanStatusResponse | null): ScanLimits | null {
  return status !== null && status.enabled ? status : null;
}

/**
 * The scan limits for this device now: null while unknown, while offline, and when the operator
 * has the scan off. The button of the add expense screen shows only for a non-null answer.
 */
export function useScanLimits(): ScanLimits | null {
  const online = syncInputs.use().online;
  const [status, setStatus] = useState<ScanStatusResponse | null>(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    void loadScanStatus().then((answer) => {
      if (live) setStatus(answer);
    });
    return () => {
      live = false;
    };
  }, [online]);
  return online ? limitsOf(status) : null;
}
