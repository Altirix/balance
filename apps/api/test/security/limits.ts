import { DEFAULT_LIMITS, type LimitsConfig } from '../../src/config';

/** Limits so loose that route tests never hit them. Security tests use their own small limits. */
export const PERMISSIVE_TEST_LIMITS: LimitsConfig = {
  rate: {
    maxTrackedKeys: 1000,
    groupCreate: { max: 1_000_000, windowSeconds: 1 },
    authFailure: { max: 1_000_000, windowSeconds: 1 },
    pushPerGroup: { max: 1_000_000, windowSeconds: 1 },
    pushPerIp: { max: 1_000_000, windowSeconds: 1 },
    pullPerGroup: { max: 1_000_000, windowSeconds: 1 },
    pullPerIp: { max: 1_000_000, windowSeconds: 1 },
    groupCreateGlobal: { max: 1_000_000, windowSeconds: 1 },
    pinAttemptPerGroup: { max: 1_000_000, windowSeconds: 1 },
    pinAttemptPerIp: { max: 1_000_000, windowSeconds: 1 },
    pinCheckPerGroup: { max: 1_000_000, windowSeconds: 1 },
    pinCheckPerIp: { max: 1_000_000, windowSeconds: 1 },
    pinHashSlots: { running: 4, queued: 1000 },
    uploadPerGroup: { max: 1_000_000, windowSeconds: 1 },
    uploadPerIp: { max: 1_000_000, windowSeconds: 1 },
    ratesPerIp: { max: 1_000_000, windowSeconds: 1 },
    groupDeletePerGroup: { max: 1_000_000, windowSeconds: 1 },
    groupDeletePerIp: { max: 1_000_000, windowSeconds: 1 },
    batchCommitEventsPerGroup: { max: 1_000_000, windowSeconds: 1 },
    batchCommitEventsPerIp: { max: 1_000_000, windowSeconds: 1 },
  },
  quota: {
    ...DEFAULT_LIMITS.quota,
    maxEventsPerGroup: 1_000_000,
    maxMembersPerGroup: 1_000_000,
  },
  sync: DEFAULT_LIMITS.sync,
  stream: DEFAULT_LIMITS.stream,
  upload: { ...DEFAULT_LIMITS.upload, maxInFlight: 1000, maxInFlightPerIp: 1000 },
  retention: DEFAULT_LIMITS.retention,
  scan: {
    ...DEFAULT_LIMITS.scan,
    perGroupPerDay: 1_000_000,
    perIp: { max: 1_000_000, windowSeconds: 1 },
    maxInFlight: 1000,
    maxInFlightPerIp: 1000,
  },
  rateFetch: DEFAULT_LIMITS.rateFetch,
};
