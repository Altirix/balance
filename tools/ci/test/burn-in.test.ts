import { describe, expect, it } from 'vitest';
import { burnIn, changedTests } from '../src/burn-in';

it('changedTests takes the unit tests that still exist, new ones first', () => {
  const diff = [
    'M\tapps/web/test/a.test.tsx',
    'A\tapps/web/test/b.test.ts',
    'D\tapps/web/test/gone.test.ts',
    'R090\tapps/web/test/old.test.ts\tapps/web/test/new.test.ts',
    'A\ttests/e2e/specs/01.test.ts',
    'A\tapps/web/src/c.ts',
  ].join('\n');

  expect(changedTests(diff)).toEqual([
    'apps/web/test/b.test.ts',
    'apps/web/test/a.test.tsx',
    'apps/web/test/new.test.ts',
  ]);
});

describe('burnIn', () => {
  /** Rounds that take `seconds` each on a clock of their own; round `failsAt` fails. */
  function run(seconds: number, failsAt?: number) {
    let time = 0;
    const round = (n: number) => {
      time += seconds * 1000;
      return n !== failsAt;
    };
    return burnIn(round, { rounds: 10, budgetSeconds: 180, now: () => time });
  }

  it('runs every round of a quick test', () => {
    expect(run(5)).toEqual({ passed: 10, failed: false });
  });

  it('stops before a round that would pass the budget', () => {
    expect(run(50)).toEqual({ passed: 3, failed: false });
  });

  it('runs once whatever it takes', () => {
    expect(run(400)).toEqual({ passed: 1, failed: false });
  });

  it('fails at the first round that fails', () => {
    expect(run(5, 4)).toEqual({ passed: 3, failed: true });
  });
});
