import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadDesignMap } from '../design-map.js';
import {
  acceptScores,
  DRIFT_LIST_PATH,
  driftKey,
  driftProblem,
  driftSlack,
  loadDriftList,
  staleDriftEntries,
} from '../design-drift.js';

/**
 * `pnpm design:drift --shots <dir>`: the drift scores spec 49 wrote to `<dir>/scores.json`, worst
 * first, with what fails. `--accept` writes the failing scores into docs/design/drift.json (new
 * entries say they are not reviewed yet), for a person to give each its reason in review.
 */
export function designDrift(shots: string, accept: boolean): string[] {
  const scores = JSON.parse(readFileSync(join(shots, 'scores.json'), 'utf8')) as Scores;
  return driftReport(scores, accept);
}

type Scores = Record<string, number>;

/** What CI's "Print drift scores" step writes before the scores (one line of JSON). */
export const SCORES_MARK = 'DESIGN_DRIFT_SCORES ';

/**
 * The scores in a CI job log (`gh api repos/<owner>/<repo>/actions/jobs/<id>/logs`): the limits
 * are set from CI's own pictures, because its browser draws text a little differently.
 */
export function scoresFromLog(log: string): Scores {
  // The step's own script is echoed into the log too (`echo "DESIGN_DRIFT_SCORES $(jq ...)"`):
  // only a line whose mark is followed by a JSON object holds the scores.
  const line = log.split('\n').find((l) => l.includes(`${SCORES_MARK}{`));
  if (line === undefined) throw new Error(`No "${SCORES_MARK.trim()}" line in the log.`);
  return JSON.parse(line.slice(line.indexOf(`${SCORES_MARK}{`) + SCORES_MARK.length)) as Scores;
}

/** `pnpm design:drift --log <file>`: the same report from the scores in a CI job log. */
export function designDriftFromLog(log: string, accept: boolean): string[] {
  return driftReport(scoresFromLog(readFileSync(log, 'utf8')), accept);
}

function driftReport(scores: Scores, accept: boolean): string[] {
  const list = loadDriftList();
  const lines = Object.entries(scores)
    .sort(([, a], [, b]) => b - a)
    .map(([key, score]) => {
      const problem = driftProblem(key, score, list);
      const slack = driftSlack(key, score, list);
      const note =
        problem !== undefined
          ? `  FAILS: ${problem}`
          : slack !== undefined
            ? `  WARNS: ${slack}`
            : '';
      return `${String(score).padStart(5)}%  ${key}${note}`;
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
