import fc from 'fast-check';
import { expect, it } from 'vitest';
import { runProgram, steps } from './any-history';
import { membersForSplit, selectableMembers } from '../src/features/expenses/data';

/** Any day of many years: before the group was made, while members come and go, and long after. */
const anyDay = fc
  .date({ min: new Date('1990-01-01'), max: new Date('2060-01-01'), noInvalidDate: true })
  .map((date) => date.toISOString().slice(0, 10));

it('an expense on any date offers someone to split with, in a group that has members', () => {
  fc.assert(
    fc.property(steps(25), anyDay, (program, day) => {
      const { state } = runProgram(program);
      fc.pre(selectableMembers(state).length > 0);

      expect(membersForSplit(state, day, [])).not.toEqual([]);
    }),
    { numRuns: 200 },
  );
});
