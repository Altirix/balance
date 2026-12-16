import { describe, expect, it } from 'vitest';
import { loadDesignMap } from '../src/design-map.js';
import {
  acceptScores,
  driftKey,
  driftProblem,
  loadDriftList,
  staleDriftEntries,
  UNREVIEWED,
  type DriftList,
} from '../src/design-drift.js';

const LIST: DriftList = {
  tolerance: 1,
  tighten: 3,
  default: 3,
  accepted: { 'balances.light': { max: 10, why: 'hero 8px lower' } },
};

describe('drift allow-list', () => {
  it('passes a pair within its allowance and the noise tolerance', () => {
    expect(driftProblem('balances.light', 10.9, LIST)).toBeUndefined();
    expect(driftProblem('expenses.light', 4, LIST)).toBeUndefined();
  });

  it('fails new drift, naming the accepted reason', () => {
    expect(driftProblem('balances.light', 11.5, LIST)).toMatch(
      /more than the 10% .*hero 8px lower/,
    );
    expect(driftProblem('expenses.light', 4.1, LIST)).toMatch(/unlisted pairs may drift 3%/);
  });

  it('asks to lower an entry once the app catches up', () => {
    expect(driftProblem('balances.light', 6.9, LIST)).toMatch(/lower its max .* from 10\.$/);
    expect(driftProblem('balances.light', 2, LIST)).toMatch(/or remove the entry/);
  });

  it('accepts scores: raises or lowers entries, keeps reasons, drops caught-up pairs', () => {
    const next = acceptScores(LIST, { 'balances.light': 12.2, 'more.dark': 5.1, 'x.light': 1 });
    expect(next.accepted).toEqual({
      'balances.light': { max: 13, why: 'hero 8px lower' },
      'more.dark': { max: 6, why: UNREVIEWED },
    });
    expect(acceptScores(LIST, { 'balances.light': 1 }).accepted).toEqual({});
  });

  it('lists only screens of the design map', () => {
    const keys = loadDesignMap().screens.flatMap((s) => [
      driftKey(s.id, 'light'),
      driftKey(s.id, 'dark'),
    ]);
    expect(staleDriftEntries(loadDriftList(), keys)).toEqual([]);
    for (const entry of Object.values(loadDriftList().accepted)) {
      expect(entry.why.trim()).not.toBe('');
    }
  });
});
