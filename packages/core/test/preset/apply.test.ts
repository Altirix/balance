import type { PresetCreatedPayload } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { applyPreset, validatePreset } from '../../src/index';
import { mid } from '../split/helpers';

function percentPreset(rows: readonly (readonly [string, number])[]): PresetCreatedPayload {
  return {
    name: 'Rent',
    split: {
      method: 'percent',
      inputs: {
        participants: rows.map(([id, basis_points]) => ({ member_id: mid(id), basis_points })),
      },
    },
  };
}

function weightPreset(rows: readonly (readonly [string, number])[]): PresetCreatedPayload {
  return {
    name: 'Weights',
    split: {
      method: 'weight',
      inputs: {
        participants: rows.map(([id, thousandths]) => ({ member_id: mid(id), thousandths })),
      },
    },
  };
}

const rent = percentPreset([
  ['A', 5000],
  ['B', 3000],
  ['C', 2000],
]);

function sharesOf(r: ReturnType<typeof applyPreset>): number[] {
  if (!r.ok) throw new Error(r.error.code);
  return r.shares.map((s) => s.amount);
}

describe('applyPreset', () => {
  it('uses the preset unchanged when everyone is active', () => {
    const r = applyPreset(rent, 9999, 'EUR', ['A', 'B', 'C']);
    expect(r.ok && r.split).toEqual(rent.split);
    expect(r.ok && r.warnings).toEqual([]);
    expect(sharesOf(r)).toEqual([4999, 3000, 2000]);
  });

  it('section 6.3 example: C inactive, 99.99 gives 6249 and 3750', () => {
    const r = applyPreset(rent, 9999, 'EUR', new Set(['A', 'B']));
    expect(sharesOf(r)).toEqual([6249, 3750]);
    if (!r.ok) throw new Error('unreachable');
    expect(r.split.method).toBe('percent');
    expect(r.warnings.map((w) => w.code)).toEqual(['MEMBER_DROPPED', 'PERCENT_RESCALED']);
    expect(r.warnings[0]?.memberId).toBe('C');
  });

  it('drops an inactive member with a 0 weight too, so the split names no inactive member', () => {
    const preset = weightPreset([
      ['A', 2000],
      ['B', 1000],
      ['C', 0],
    ]);
    const r = applyPreset(preset, 300, 'EUR', ['A', 'B']);
    expect(r.ok && r.split.method !== 'item' && r.split.inputs.participants).toEqual([
      { member_id: 'A', thousandths: 2000 },
      { member_id: 'B', thousandths: 1000 },
    ]);
    expect(r.ok && r.warnings.map((w) => [w.code, w.memberId])).toEqual([['MEMBER_DROPPED', 'C']]);
  });

  it('does not change the saved preset', () => {
    const copy = structuredClone(rent);
    applyPreset(rent, 9999, 'EUR', ['A']);
    expect(rent).toEqual(copy);
  });

  it('keeps weights as they are after a drop', () => {
    const preset = weightPreset([
      ['A', 2000],
      ['B', 1000],
      ['C', 1000],
    ]);
    const r = applyPreset(preset, 300, 'EUR', ['A', 'B']);
    expect(sharesOf(r)).toEqual([200, 100]);
    expect(r.ok && r.split).toEqual(
      weightPreset([
        ['A', 2000],
        ['B', 1000],
      ]).split,
    );
    expect(r.ok && r.warnings.map((w) => w.code)).toEqual(['MEMBER_DROPPED']);
  });

  it('falls back to equal among active members when no preset member is active', () => {
    const r = applyPreset(rent, 1000, 'EUR', ['Z', 'Y']);
    expect(sharesOf(r)).toEqual([500, 500]);
    if (!r.ok) throw new Error('unreachable');
    expect(r.split.method).toBe('equal');
    expect(r.warnings.map((w) => w.code)).toEqual([
      'MEMBER_DROPPED',
      'MEMBER_DROPPED',
      'MEMBER_DROPPED',
      'FALLBACK_EQUAL',
    ]);
  });

  it('falls back when the remaining members all weigh 0', () => {
    const preset = percentPreset([
      ['A', 10000],
      ['B', 0],
    ]);
    const r = applyPreset(preset, 1000, 'EUR', ['B', 'D']);
    expect(sharesOf(r)).toEqual([500, 500]);
  });

  it('returns NO_ACTIVE_MEMBERS when nobody is active', () => {
    const r = applyPreset(rent, 1000, 'EUR', []);
    expect(r).toMatchObject({ ok: false, error: { code: 'NO_ACTIVE_MEMBERS' } });
  });

  it('ignores active members outside the preset', () => {
    const r = applyPreset(rent, 1000, 'EUR', ['A', 'B', 'C', 'D']);
    expect(sharesOf(r)).toEqual([500, 300, 200]);
  });

  it('mirrors a refund', () => {
    const r = applyPreset(rent, -9999, 'EUR', ['A', 'B']);
    expect(sharesOf(r)).toEqual([-6249, -3750]);
  });

  it('returns error values for expected failures', () => {
    expect(applyPreset(rent, 0, 'EUR', ['A'])).toMatchObject({
      ok: false,
      error: { code: 'EXPENSE_ZERO' },
    });
    expect(applyPreset(rent, 1.5, 'EUR', ['A'])).toMatchObject({
      ok: false,
      error: { code: 'MONEY_NOT_INTEGER' },
    });
    expect(applyPreset(rent, 100, 'XXXX', ['A'])).toMatchObject({
      ok: false,
      error: { code: 'CURRENCY_UNKNOWN' },
    });
  });

  it('rejects an exact preset as a value', () => {
    const exact = {
      name: 'Exact',
      split: { method: 'exact', inputs: { participants: [{ member_id: mid('A'), amount: 100 }] } },
    } as unknown as PresetCreatedPayload;
    expect(applyPreset(exact, 100, 'EUR', ['A'])).toMatchObject({
      ok: false,
      error: { code: 'PRESET_METHOD_UNSUPPORTED' },
    });
  });

  it('rejects a broken preset as a value', () => {
    const bad = percentPreset([
      ['A', 5000],
      ['B', 4000],
    ]);
    expect(applyPreset(bad, 100, 'EUR', ['A', 'B'])).toMatchObject({
      ok: false,
      error: { code: 'PERCENT_SUM_MISMATCH' },
    });
  });
});

describe('validatePreset', () => {
  it('accepts valid percent and weight presets', () => {
    expect(validatePreset(rent)).toEqual([]);
    expect(
      validatePreset(
        weightPreset([
          ['A', 1500],
          ['B', 1000],
        ]),
      ),
    ).toEqual([]);
  });

  it('reports sum, range, duplicate, empty and zero-weight problems', () => {
    const codes = (p: PresetCreatedPayload) => validatePreset(p).map((i) => i.code);
    expect(codes(percentPreset([['A', 9000]]))).toEqual(['PERCENT_SUM_MISMATCH']);
    expect(codes(percentPreset([['A', 10001]]))).toEqual(['PERCENT_OUT_OF_RANGE']);
    expect(
      codes(
        percentPreset([
          ['A', 5000],
          ['A', 5000],
        ]),
      ),
    ).toEqual(['DUPLICATE_MEMBER']);
    expect(codes(percentPreset([]))).toEqual(['NO_PARTICIPANTS']);
    expect(
      codes(
        weightPreset([
          ['A', 0],
          ['B', 0],
        ]),
      ),
    ).toEqual(['WEIGHT_SUM_ZERO']);
  });

  it('reports a bad name and an unknown member', () => {
    expect(validatePreset({ ...rent, name: '' }).map((i) => i.code)).toEqual([
      'PRESET_NAME_INVALID',
    ]);
    const issues = validatePreset(rent, { memberIds: ['A', 'B'] });
    expect(issues).toMatchObject([{ code: 'UNKNOWN_MEMBER' }]);
  });

  it('rejects the equal method', () => {
    const equal = {
      name: 'Eq',
      split: { method: 'equal', inputs: { participants: [{ member_id: mid('A') }] } },
    } as unknown as PresetCreatedPayload;
    expect(validatePreset(equal).map((i) => i.code)).toEqual(['PRESET_METHOD_UNSUPPORTED']);
  });
});

const ids = ['A', 'B', 'C', 'D', 'E'];
const presetArb = fc
  .tuple(
    fc.subarray(ids, { minLength: 1 }),
    fc.constantFrom('percent', 'weight'),
    fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 5, maxLength: 5 }),
  )
  .map(([members, method, ws]): PresetCreatedPayload => {
    if (method === 'weight')
      return weightPreset(members.map((m, i) => [m, (ws[i] as number) * 10]));
    const total = ws.slice(0, members.length).reduce((a, b) => a + b, 0);
    const bps = members.map((_, i) => Math.floor(((ws[i] as number) * 10000) / total));
    bps[0] = (bps[0] as number) + 10000 - bps.reduce((a, b) => a + b, 0);
    return percentPreset(members.map((m, i) => [m, bps[i] as number]));
  });
const amountArb = fc.integer({ min: 1, max: 1_000_000_000 }).chain((n) => fc.constantFrom(n, -n));
const activeArb = fc.subarray(['A', 'B', 'C', 'D', 'E', 'F'], { minLength: 1 });

describe('applyPreset properties', () => {
  it('shares sum to the amount for any active set', () => {
    fc.assert(
      fc.property(presetArb, amountArb, activeArb, (preset, amount, active) => {
        const r = applyPreset(preset, amount, 'EUR', active);
        expect(r.ok).toBe(true);
        if (r.ok) {
          expect(r.shares.reduce((a, s) => a + s.amount, 0)).toBe(amount);
          expect(r.shares.every((s) => active.includes(s.member_id))).toBe(true);
        }
      }),
    );
  });

  it('is deterministic and independent of the order of active members', () => {
    fc.assert(
      fc.property(presetArb, amountArb, activeArb, (preset, amount, active) => {
        const a = applyPreset(preset, amount, 'EUR', active);
        const b = applyPreset(preset, amount, 'EUR', [...active].reverse());
        expect(b).toEqual(a);
        expect(applyPreset(preset, amount, 'EUR', active)).toEqual(a);
      }),
    );
  });

  it('every generated preset validates', () => {
    fc.assert(
      fc.property(presetArb, (preset) => {
        expect(validatePreset(preset)).toEqual([]);
      }),
    );
  });
});
