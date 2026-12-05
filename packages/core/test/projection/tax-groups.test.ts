import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isOpenReceipt } from '../../src/index';
import { runProgram, steps } from './program';

describe('random programs make receipts with tax groups (04 section 3.11)', () => {
  it('both open and counted receipts with tax groups appear and fold', () => {
    let withGroups = 0;
    let counted = 0;
    let included = 0;
    for (const program of fc.sample(steps(40), { numRuns: 60, seed: 7 })) {
      const log = runProgram(program);
      for (const e of Object.values(log.state.expenses)) {
        const split = e.data.split;
        if (split.method !== 'item' || split.inputs.tax_groups === undefined) continue;
        withGroups += 1;
        if (split.inputs.tax_included) included += 1;
        if (!isOpenReceipt(split)) counted += 1;
      }
    }
    expect(withGroups).toBeGreaterThan(5);
    expect(counted).toBeGreaterThan(0);
    expect(included).toBeGreaterThan(0);
  });
});
