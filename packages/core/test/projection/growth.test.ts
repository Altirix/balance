import { EVENT_TYPES, newId, type StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import { ProjectionBuilder } from '../../src/index';
import { workOf } from '../support/work';
import { SAVED_LOGS } from './saved-logs';
import { append, scaledLog } from './scaled-log';

/*
 * One event may cost what it holds, never what the group holds: else a few cheap requests keep
 * the server and every device busy (Fable review S1, S2). Each event of the saved logs is sent
 * many times into a group that grows as much, once to its own entity and once to new ones. Sent
 * 4 times as often into a group 4 times as large, it may take 4 times the work; work that grows
 * with the group takes 16 times.
 */

const SMALL = 15;
const LARGE = 60;
const MOST = 5;

/** Event types whose work does grow with the group, and the budget the server charges for it. */
const CHARGED: Partial<Record<StoredEvent['type'], string>> = {
  'batch.rolled_back': 'commitWork, for each entry of the batch (rollbackWorkUnits)',
};

/** The work of sending each event of `log` `times` over, by type and target. */
function costs(log: readonly StoredEvent[], times: number): { name: string; work: number }[] {
  const out: { name: string; work: number }[] = [];
  scaledLog(log, times, (event, state) => {
    for (const target of ['same entity', 'new entity']) {
      const builder = new ProjectionBuilder(state);
      const work = workOf(() => {
        for (let i = 0; i < times; i++) {
          const entity_id = target === 'same entity' ? event.entity_id : newId();
          append(builder, { ...event, id: newId(), batch_id: null, entity_id } as StoredEvent);
        }
      });
      out.push({ name: `${event.type}, ${target}`, work });
    }
  });
  return out;
}

describe('the work of an event', () => {
  it('is checked for every event type', () => {
    const seen = new Set(SAVED_LOGS.flat().map((event) => event.type));
    expect(EVENT_TYPES.filter((type) => !seen.has(type))).toEqual([]);
  });

  it('does not grow with the group, unless the server charges for it', () => {
    const growing = SAVED_LOGS.flatMap((log) => {
      const small = costs(log, SMALL);
      return costs(log, LARGE).flatMap(({ name, work }, i) => {
        const ratio = work / (small[i]?.work ?? 0);
        return ratio > MOST ? [`${name}: ${ratio.toFixed(1)} times the work`] : [];
      });
    });
    const types = [...new Set(growing.map((line) => line.split(',')[0]))];

    expect(types, growing.join('\n')).toEqual(Object.keys(CHARGED));
  });
});
