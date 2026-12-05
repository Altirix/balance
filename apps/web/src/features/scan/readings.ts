import { SCAN_FEW_CORES, SCAN_LOW_MEMORY_GB, SCAN_READINGS } from './constants';

/** The facts of the device that the rule reads. Both are missing in some browsers. */
export interface DeviceFacts {
  hardwareConcurrency?: number;
  deviceMemory?: number;
}

/**
 * How many readings to make of each photo: `SCAN_READINGS`, or 1 on a device with 4 cores or
 * fewer, or 4 GB of memory or fewer. A fact the browser does not give counts for nothing. Pure.
 */
export function readingCount(facts: DeviceFacts, wanted: number = SCAN_READINGS): number {
  const { hardwareConcurrency: cores, deviceMemory: memory } = facts;
  if (cores !== undefined && cores <= SCAN_FEW_CORES) return 1;
  if (memory !== undefined && memory <= SCAN_LOW_MEMORY_GB) return 1;
  return Math.max(1, wanted);
}

/** `readingCount` for this browser. */
export function deviceReadingCount(): number {
  const nav = navigator as Navigator & { deviceMemory?: number };
  return readingCount({
    ...(nav.hardwareConcurrency === undefined
      ? {}
      : { hardwareConcurrency: nav.hardwareConcurrency }),
    ...(nav.deviceMemory === undefined ? {} : { deviceMemory: nav.deviceMemory }),
  });
}
