import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDesignMap } from '../design-map.js';
import {
  acceptScores,
  DRIFT_LIST_PATH,
  driftKey,
  driftProblem,
  loadDriftList,
  staleDriftEntries,
} from '../design-drift.js';

/**
 * `pnpm design:drift --shots <dir>`: the drift scores spec 49 wrote to `<dir>/scores.json`, worst
 * first, with what fails. `--accept` writes the failing scores into docs/design/drift.json (new
 * entries say they are not reviewed yet), for a person to give each its reason in review.
 */
export function designDrift(shots: string, accept: boolean): string[] {
  const scores = JSON.parse(readFileSync(join(shots, 'scores.json'), 'utf8')) as Record<
    string,
    number
  >;
  const list = loadDriftList();
  const lines = Object.entries(scores)
    .sort(([, a], [, b]) => b - a)
    .map(([key, score]) => {
      const problem = driftProblem(key, score, list);
      return `${String(score).padStart(5)}%  ${key}${problem === undefined ? '' : `  FAILS: ${problem}`}`;
    });
  const keys = loadDesignMap().screens.flatMap((s) => [
    driftKey(s.id, 'light'),
    driftKey(s.id, 'dark'),
  ]);
  const stale = staleDriftEntries(list, keys).map((key) => `stale entry: ${key}`);
  if (accept) {
    const next = acceptScores(list, scores);
    for (const key of staleDriftEntries(next, keys)) delete next.accepted[key];
    writeFileSync(DRIFT_LIST_PATH, `${JSON.stringify(next, null, 2)}\n`);
  }
  return [...lines, ...stale];
}
