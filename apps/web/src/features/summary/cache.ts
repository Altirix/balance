import { summarize, type ProjectionState, type Summary, type SummaryRange } from '@balance/core';

// One summary per state and range: a new state (any change to the group) starts afresh.
const summaries = new WeakMap<ProjectionState, Map<string, Summary>>();

/** `summarize(state, range)`, worked out once for each state and range however often a screen draws. */
export function summaryOf(state: ProjectionState, range: SummaryRange): Summary {
  const key = `${range.from ?? ''}/${range.to ?? ''}`;
  let byRange = summaries.get(state);
  if (byRange === undefined) {
    byRange = new Map();
    summaries.set(state, byRange);
  }
  const known = byRange.get(key);
  if (known !== undefined) return known;
  const summary = summarize(state, range);
  byRange.set(key, summary);
  return summary;
}
