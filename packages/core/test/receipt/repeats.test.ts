import { describe, expect, it } from 'vitest';
import { findRepeatedRuns, sameLine, type RepeatLine } from '../../src/receipt/index';

const L = (name: string, amount: number, itemNumber: string | null = null): RepeatLine => ({
  name,
  amount,
  itemNumber,
});
const A = L('MILK 2L', 150, '1001');
const B = L('BREAD', 120, '1002');
const C = L('EGGS 12', 300, '1003');
const D = L('APPLES', 250, '1004');
const E = L('CHEESE', 450, '1005');

describe('repeated runs of lines', () => {
  it.each([
    ['no repeat', [A, B, C, D], []],
    ['one item bought twice is not a copy', [A, B, B, C], []],
    ['the same item bought again far below is not a copy', [A, B, C, D, A, E], []],
    ['a run read twice', [A, B, C, B, C, D], [{ first: 1, copy: 3, length: 2 }]],
    ['a longer run read twice', [A, B, C, D, A, B, C, D, E], [{ first: 0, copy: 4, length: 4 }]],
    [
      'two separate copies',
      [A, B, A, B, C, D, E, D, E],
      [
        { first: 0, copy: 2, length: 2 },
        { first: 5, copy: 7, length: 2 },
      ],
    ],
  ] as const)('%s', (_name, lines, runs) => {
    expect(findRepeatedRuns(lines)).toEqual(runs);
  });

  it('a copy never overlaps the run it repeats', () => {
    // A A A A: one run of two repeated, not three overlapping.
    expect(findRepeatedRuns([A, A, A, A])).toEqual([{ first: 0, copy: 2, length: 2 }]);
  });

  it('same line: the amount and the item number, else a like name', () => {
    expect(sameLine(A, { ...A, name: 'MLK 2L' })).toBe(true);
    expect(sameLine(A, { ...A, itemNumber: '1009' })).toBe(false);
    expect(sameLine(A, { ...A, amount: 151 })).toBe(false);
    expect(sameLine(L('MILK 2L', 150), L('MILK 2L', 150))).toBe(true);
    expect(sameLine(L('MILK 2L', 150), L('BUTTER', 150))).toBe(false);
  });
});
