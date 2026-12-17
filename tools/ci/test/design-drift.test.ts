import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadDesignMap } from '../src/design-map.js';
import {
  acceptScores,
  driftKey,
  driftProblem,
  driftSlack,
  loadDriftList,
  staleDriftEntries,
  UNREVIEWED,
  type DriftList,
} from '../src/design-drift.js';
import {
  designDrift,
  designDriftFromLog,
  SCORES_MARK,
  scoresFromLog,
} from '../src/design-review/drift.js';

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

  it('passes, with a warning to lower the entry, once the app catches up', () => {
    expect(driftProblem('balances.light', 6.9, LIST)).toBeUndefined();
    expect(driftSlack('balances.light', 6.9, LIST)).toMatch(/lower its max .* from 10\.$/);
    expect(driftSlack('balances.light', 2, LIST)).toMatch(/or remove the entry/);
    expect(driftSlack('balances.light', 7.5, LIST)).toBeUndefined();
    expect(driftSlack('expenses.light', 1, LIST)).toBeUndefined();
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

describe('scores from a CI log', () => {
  it('reads the one line of JSON after the mark, with the runner prefix', () => {
    const log = [
      '2026-12-16T05:00:00.0000000Z ##[group]Run f=test-results/design-compare/scores.json',
      `2026-12-16T05:00:00.5000000Z if [ -f "$f" ]; then echo "${SCORES_MARK}$(jq -c . "$f")"; fi`,
      `2026-12-16T05:00:01.0000000Z ${SCORES_MARK}{"add-expense.light":14.1,"expenses.dark":4.8}`,
    ].join('\n');
    expect(scoresFromLog(log)).toEqual({ 'add-expense.light': 14.1, 'expenses.dark': 4.8 });
  });

  it('says when the log has no scores', () => {
    expect(() => scoresFromLog('nothing here')).toThrow(/DESIGN_DRIFT_SCORES/);
  });
});

describe('scores of spec 49 parts in different e2e halves', () => {
  const scoreLine = (scores: Record<string, number>) =>
    `2026-12-17T19:00:00.0000000Z ${SCORES_MARK}${JSON.stringify(scores)}`;
  // A report line: `<score>%  <key>`, then what fails or warns.
  const reported = (lines: string[], key: string) =>
    lines.some((line) => line.trim().split(/\s+/)[1] === key);

  it('reports the scores of every log given, and skips a half that took no screens', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drift-logs-'));
    const logs = [
      [scoreLine({ 'balances.light': 1.2 }), 'half 1'],
      [scoreLine({ 'expenses.light': 2.3 }), 'half 2'],
      [['no spec 49 here'], 'half 3'],
    ].map(([lines, name]) => {
      const file = join(dir, `${String(name)}.log`);
      writeFileSync(file, [lines].flat().join('\n'));
      return file;
    });

    const lines = designDriftFromLog(logs, false);

    expect(reported(lines, 'balances.light')).toBe(true);
    expect(reported(lines, 'expenses.light')).toBe(true);
  });

  it('says when no log has scores', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drift-logs-'));
    const file = join(dir, 'job.log');
    writeFileSync(file, 'nothing here');

    expect(() => designDriftFromLog([file], false)).toThrow(/DESIGN_DRIFT_SCORES/);
  });

  it('reads the score file of each half from a design-compare folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drift-shots-'));
    writeFileSync(join(dir, 'scores-1.json'), JSON.stringify({ 'balances.light': 1.2 }));
    writeFileSync(join(dir, 'scores-2.json'), JSON.stringify({ 'expenses.light': 2.3 }));
    writeFileSync(join(dir, 'balances.png'), '');

    const lines = designDrift(dir, false);

    expect(reported(lines, 'balances.light')).toBe(true);
    expect(reported(lines, 'expenses.light')).toBe(true);
  });
});
