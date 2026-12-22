import { DEFAULT_CATEGORIES, StoredEvent } from '@balance/schema';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { project, ProjectionError } from '../../src/index';
import { codeOfFor } from '../support/errors';

/*
 * Logs that groups may hold on a server today, with the state each must fold to and what the fold
 * says to damaged copies. Never change saved/logs.json: an old log must read the same in every
 * later version. A deliberate change of the saved results: `vitest run saved-logs -u`, and read
 * the diff. The results were first checked against a second, separately written fold.
 */
const SAVED = resolve(import.meta.dirname, 'saved');
const LOGS = (JSON.parse(readFileSync(`${SAVED}/logs.json`, 'utf8')) as unknown[][]).map((log) =>
  log.map((e) => StoredEvent.parse(e)),
);

const codeOf = codeOfFor(ProjectionError);

/** Each way to damage event `i` of a log; null when the log has nothing to damage that way. */
const DAMAGE: Record<string, (log: StoredEvent[], i: number) => StoredEvent[] | null> = {
  'an event is missing': (log, i) =>
    log.filter((_, j) => j !== i).map((e, j) => ({ ...e, seq: j + 1 })),
  'a wrong entity version': (log, i) => patched(log, i, { entity_version: i % 4 }),
  'the entity of another event': (log, i) =>
    patched(log, i, { entity_id: log[(i * 7) % log.length]?.entity_id }),
  'a gap in the seqs': (log, i) => patched(log, i, { seq: i + 2 + (i % 3) }),
  'the payload of another event of its type': (log, i) => {
    const same = log.filter((e, j) => j !== i && e.type === log[i]?.type);
    return same.length === 0 ? null : patched(log, i, { payload: same[i % same.length]?.payload });
  },
  'the ID of a default category': (log, i) =>
    log[i]?.type === 'category.created'
      ? patched(log, i, { entity_id: DEFAULT_CATEGORIES[0]?.entityId })
      : null,
};

function patched(log: readonly StoredEvent[], i: number, patch: object): StoredEvent[] {
  return log.map((e, j) => (j === i ? ({ ...e, ...patch } as StoredEvent) : e));
}

/** What the fold says to the log damaged at each event: "ok", or the code it refuses it with. */
function verdicts(log: StoredEvent[]) {
  return Object.fromEntries(
    Object.entries(DAMAGE).map(([name, damage]) => [
      name,
      Object.fromEntries(
        log.flatMap((e, i) => {
          const bad = damage(log, i);
          return bad === null ? [] : [[e.seq, codeOf(() => project(bad)) ?? 'ok']];
        }),
      ),
    ]),
  );
}

/** One line for each record, with sorted keys, so a diff names what changed. */
function lines(value: object): string {
  const sorted = (_: string, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v;
  const part = ([key, v]: [string, unknown]) =>
    v !== null && typeof v === 'object'
      ? [`${key}:`, ...Object.entries(v).map(([k, r]) => `  ${k} ${JSON.stringify(r, sorted)}`)]
      : [`${key}: ${JSON.stringify(v)}`];
  return `${Object.entries(value).flatMap(part).join('\n')}\n`;
}

describe('a saved log', () => {
  it.each(LOGS.map((log, n) => ({ log, name: String(n + 1) })))(
    'folds to its saved state: log $name',
    async ({ log, name }) => {
      await expect(
        lines({
          ...project(log),
          history: 'left out: its records are the states after each event',
        }),
      ).toMatchFileSnapshot(`${SAVED}/${name}.state.txt`);
    },
  );

  it.each(LOGS.map((log, n) => ({ log, name: String(n + 1) })))(
    'is refused for the saved reason when damaged: log $name',
    async ({ log, name }) => {
      await expect(lines(verdicts(log))).toMatchFileSnapshot(`${SAVED}/${name}.damaged.txt`);
    },
  );
});
