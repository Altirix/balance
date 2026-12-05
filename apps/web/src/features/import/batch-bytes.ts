import type { ImportPlan } from '@balance/core';
import { DEFAULT_MAX_BATCH_BYTES } from '@balance/schema';
import { EVENT_ROW_OVERHEAD_BYTES, PAYLOAD_STORAGE_RATIO } from './constants';

const encoder = new TextEncoder();

/** Bytes that the server counts for one event with this payload (`eventStorageBytes`). */
export function countedEventBytes(payload: unknown): number {
  const [num, den] = PAYLOAD_STORAGE_RATIO;
  const json = encoder.encode(JSON.stringify(payload)).length;
  return Math.ceil((json * num) / den) + EVENT_ROW_OVERHEAD_BYTES;
}

/**
 * Counted bytes of the batch events of a plan. The server counts staged events only, so the
 * commit event (the last one) is not part of the sum.
 */
export function countedPlanBytes(plan: Pick<ImportPlan, 'events'>): number {
  let total = 0;
  const body = plan.events.slice(0, -1);
  for (const event of body) total += countedEventBytes(event.payload);
  return total;
}

/** True when the plan is over the batch byte cap, so the server would refuse it part way. */
export function planTooLarge(
  plan: Pick<ImportPlan, 'events'>,
  limit: number = DEFAULT_MAX_BATCH_BYTES,
): boolean {
  return countedPlanBytes(plan) > limit;
}
