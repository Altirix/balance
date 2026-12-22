import { useEffect, useState } from 'react';
import type { ScanStatusResponse } from '@balance/schema';
import { getScanStatus } from '../../api/scan';
import { syncInputs } from '../../state/sync-status';
import type { ScanLimits } from './run';

let cached: Promise<ScanStatusResponse | null> | null = null;

/** Reads `GET /v1/scan/status` once per page. No answer (offline, an error) is null and not kept. */
export function loadScanStatus(
  fetcher: (signal?: AbortSignal) => Promise<ScanStatusResponse> = getScanStatus,
): Promise<ScanStatusResponse | null> {
  if (cached !== null) return cached;
  const pending: Promise<ScanStatusResponse | null> = fetcher()
    .catch(() => null)
    .then((answer) => {
      if (answer === null && cached === pending) cached = null;
      return answer;
    });
  cached = pending;
  return pending;
}

/** @internal For tests. */
export function resetScanStatus(): void {
  cached = null;
}

/** Null while unknown, while offline, and when the operator has the scan off. */
export function useScanLimits(): ScanLimits | null {
  const online = syncInputs.use().online;
  const [status, setStatus] = useState<ScanStatusResponse | null>(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    loadScanStatus()
      .then((answer) => {
        if (live) setStatus(answer);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [online]);
  return online && status?.enabled === true ? status : null;
}
