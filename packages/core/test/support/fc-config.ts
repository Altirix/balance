import type { Parameters } from 'fast-check';

function intFromEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${name} must be an integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

/** Default number of runs for each property. Override with FC_NUM_RUNS. */
export const DEFAULT_NUM_RUNS = 200;

/**
 * Shared fast-check run settings. Pass to `fc.assert(property, fcParams())`.
 * Set FC_SEED to replay a failure. Set FC_NUM_RUNS to run more or fewer cases.
 */
export function fcParams(overrides: Parameters<unknown> = {}): Parameters<unknown> {
  const seed = intFromEnv('FC_SEED');
  return {
    numRuns: intFromEnv('FC_NUM_RUNS') ?? DEFAULT_NUM_RUNS,
    ...(seed === undefined ? {} : { seed }),
    ...overrides,
  };
}
