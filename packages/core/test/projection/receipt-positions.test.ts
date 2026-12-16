import fc from 'fast-check';
import type { StoredEvent } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  project,
  receiptPositionViolations,
  type ProjectionState,
} from '../../src/index';
import {
  body,
  clientEvent,
  expensePayload,
  flatGroup,
  KIND,
  uid,
  type LogBuilder,
} from './builders';
import { runProgram, steps } from './program';
import * as ref from './reference/index';
import { codeOfFor } from '../support/errors';

/*
 * Receipt positions and pictures on an item split (I24, 02 Architecture 13.5): optional display
 * data. Old events fold as before, a position never changes money, item assignment keeps the
 * positions, and both folds refuse a position that points at no picture.
 */

const E = uid(KIND.entity, 700);
const BREAD = uid(KIND.item, 11);
const MILK = uid(KIND.item, 12);
const PIC_A = uid(KIND.entity, 801);
const PIC_B = uid(KIND.entity, 802);

const box = (y: number) => ({ x0: 200, y0: y, x1: 9500, y1: y + 400 });

function receipt(payer: string, other: string, extra: Record<string, unknown> = {}) {
  return expensePayload(
    1000,
    payer,
    [
      [payer, 400],
      [other, 600],
    ],
    {
      split: {
        method: 'item',
        inputs: {
          items: [
            { item_id: BREAD, price: 400, assignees: [{ member_id: payer, weight: 1 }] },
            { item_id: MILK, price: 600, assignees: [{ member_id: other, weight: 1 }] },
          ],
          discount: 0,
          tax: 0,
          tax_included: false,
          tip: 0,
          ...extra,
        },
      },
    },
  );
}

function withPositions(payer: string, other: string) {
  const plain = receipt(payer, other);
  const split = plain.split as { inputs: { items: Record<string, unknown>[] } };
  // Milk was printed twice and combined: both places are kept, the first as its position.
  const items = split.inputs.items.map((l, i) => {
    const position = {
      picture: i,
      box: box(1000 + i * 500),
      ...(i === 0 ? { coupon: box(1500) } : {}),
    };
    return i === 1
      ? { ...l, position, positions: [position, { picture: 1, box: box(3000) }] }
      : { ...l, position };
  });
  return {
    ...plain,
    split: {
      method: 'item',
      inputs: {
        ...split.inputs,
        items,
        receipt_pictures: [
          { attachment_id: PIC_A, top: 0 },
          { attachment_id: PIC_B, top: 21_000 },
        ],
      },
    },
  };
}

const codeOf = codeOfFor();

function sameAsReference(events: readonly StoredEvent[]): void {
  expect(project(events)).toEqual(ref.project(events));
}

function sharesOf(state: ProjectionState) {
  return state.expenses[E]?.data.shares.map((s) => [s.member_id, s.amount, s.base_amount]);
}

describe('receipt positions in the fold (I24)', () => {
  it('fold the same money with and without positions', () => {
    const plain = flatGroup();
    plain.log.add(E, body('expense.created', receipt(plain.ana, plain.ben)));
    const placed = flatGroup();
    placed.log.add(E, body('expense.created', withPositions(placed.ana, placed.ben)));
    expect(sharesOf(placed.log.state)).toEqual(sharesOf(plain.log.state));
    expect([...computeBalances(placed.log.state)]).toEqual([...computeBalances(plain.log.state)]);
    const split = placed.log.state.expenses[E]?.data.split;
    expect(split?.method === 'item' && split.inputs.receipt_pictures?.length).toBe(2);
    sameAsReference(placed.log.events);
  });

  it('keeps the positions when members tap their items', () => {
    const { log, ana, ben }: { log: LogBuilder; ana: string; ben: string } = flatGroup();
    log.add(E, body('expense.created', withPositions(ana, ben)));
    log.add(
      E,
      body('expense.items_assigned', {
        assignments: [{ item_id: BREAD, member_id: ben, weight: 1 }],
      }),
    );
    const split = log.state.expenses[E]?.data.split;
    if (split?.method !== 'item') throw new Error('no receipt');
    expect(split.inputs.items[0]?.position).toEqual({
      picture: 0,
      box: box(1000),
      coupon: box(1500),
    });
    expect(split.inputs.items[1]?.position?.picture).toBe(1);
    expect(split.inputs.items[1]?.positions?.map((p) => p.box.y0)).toEqual([1500, 3000]);
    sameAsReference(log.events);
  });

  it('both folds refuse a position that names no picture or leaves its picture', () => {
    const { log, ana, ben } = flatGroup();
    const good = withPositions(ana, ben);
    const inputs = (good.split as { inputs: Record<string, unknown> }).inputs;
    const items = inputs.items as Record<string, unknown>[];
    const cases = [
      { ...inputs, receipt_pictures: [{ attachment_id: PIC_A, top: 0 }] },
      { ...inputs, receipt_pictures: undefined },
      {
        ...inputs,
        items: [
          { ...items[0], position: { picture: 0, box: { ...box(1000), x1: 10_001 } } },
          items[1],
        ],
      },
      {
        ...inputs,
        items: [
          items[0],
          {
            ...items[1],
            positions: [
              { picture: 1, box: box(1500) },
              { picture: 2, box: box(0) },
            ],
          },
        ],
      },
      {
        ...inputs,
        receipt_pictures: [
          { attachment_id: PIC_A, top: 0 },
          { attachment_id: PIC_A, top: 10 },
        ],
      },
    ];
    for (const bad of cases) {
      const payload = { ...good, split: { method: 'item', inputs: bad } };
      // The schema refuses these too; the folds check again.
      const valid = clientEvent(log.state, E, body('expense.created', good));
      const stored = log.stamp({ ...valid, payload } as typeof valid);
      expect(codeOf(() => project([...log.events, stored]))).toBe('INVARIANT_VIOLATION');
      expect(codeOf(() => ref.project([...log.events, stored]))).toBe('INVARIANT_VIOLATION');
    }
  });

  it('names each broken rule', () => {
    expect(
      receiptPositionViolations({
        items: [
          {
            item_id: BREAD as never,
            price: 1,
            assignees: [],
            position: { picture: 2, box: box(0) },
          },
        ],
        discount: 0,
        tax: 0,
        tax_included: false,
        tip: 0,
        receipt_pictures: [{ attachment_id: PIC_A, top: 0 }],
      }).map((v) => v.invariant),
    ).toEqual(['I24']);
  });

  it('random programs make receipts with pictures, and both folds agree on them', () => {
    let pictured = 0;
    for (const program of fc.sample(steps(40), { numRuns: 60, seed: 11 })) {
      const log = runProgram(program);
      for (const e of Object.values(log.state.expenses)) {
        const split = e.data.split;
        if (split.method === 'item' && (split.inputs.receipt_pictures?.length ?? 0) > 0) {
          pictured += 1;
        }
      }
      sameAsReference(log.events);
    }
    expect(pictured).toBeGreaterThan(5);
  });
});
