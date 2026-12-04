import { createHash } from 'node:crypto';
import { EventId, ExpenseId, isUuidV7 } from '@balance/schema';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  occurrenceEventId,
  occurrenceExpenseId,
  occurrenceKey,
  occurrenceUuid,
} from '../../src/recurrence/index';
import { sha256 } from '../../src/recurrence/sha256';
import { fcParams } from '../support/fc-config';
import { GROUP_ID, KIND, OTHER_GROUP_ID, uid } from '../projection/builders';

const BILL = uid(KIND.entity, 1);
const OTHER_BILL = uid(KIND.entity, 2);

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

describe('sha256', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    [
      'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    ],
  ])('FIPS 180 vector %j', (input, expected) => {
    expect(hex(sha256(input))).toBe(expected);
  });

  it('matches node:crypto for any string, including block edges and non-ASCII', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme', maxLength: 200 }), (s) => {
        expect(hex(sha256(s))).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
      }),
      fcParams(),
    );
    for (const n of [55, 56, 57, 63, 64, 65, 119, 120]) {
      const s = 'x'.repeat(n);
      expect(hex(sha256(s))).toBe(createHash('sha256').update(s).digest('hex'));
    }
  });
});

describe('idempotency key (section 8.2)', () => {
  it('is billId:date', () => {
    expect(occurrenceKey('bill1', '2026-10-15')).toBe('bill1:2026-10-15');
    expect(occurrenceKey(BILL, '2026-11-15')).toBe(`${BILL}:2026-11-15`);
  });

  it('rejects an invalid date or an empty bill ID', () => {
    expect(() => occurrenceKey(BILL, '2026-02-30')).toThrow(/DATE_INVALID/);
    expect(() => occurrenceKey('', '2026-02-01')).toThrow(/RULE_INVALID/);
  });
});

describe('deterministic occurrence IDs', () => {
  it('are stable across calls and releases (pinned values)', () => {
    // These values must never change: a change would let a re-run worker post a run twice.
    const event = occurrenceEventId(GROUP_ID, BILL, '2027-01-31');
    const expense = occurrenceExpenseId(GROUP_ID, BILL, '2027-01-31');
    expect(event).toBe(occurrenceEventId(GROUP_ID, BILL, '2027-01-31'));
    expect({ event, expense }).toMatchInlineSnapshot(`
      {
        "event": "01a3690a-9c00-76a5-a4fb-a09b38e5d69a",
        "expense": "01a3690a-9c00-72c5-be33-dd37d2300447",
      }
    `);
  });

  it('are valid UUIDv7 with the run date as timestamp', () => {
    const id = occurrenceUuid('event', GROUP_ID, BILL, '2027-01-31');
    expect(isUuidV7(id)).toBe(true);
    expect(EventId.safeParse(id).success).toBe(true);
    expect(ExpenseId.safeParse(occurrenceExpenseId(GROUP_ID, BILL, '2027-01-31')).success).toBe(
      true,
    );
    const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
    expect(ms).toBe(Date.UTC(2027, 0, 31));
  });

  it('differ by kind, group, bill and date', () => {
    const ids = new Set([
      occurrenceUuid('event', GROUP_ID, BILL, '2027-01-31'),
      occurrenceUuid('expense', GROUP_ID, BILL, '2027-01-31'),
      occurrenceUuid('event', OTHER_GROUP_ID, BILL, '2027-01-31'),
      occurrenceUuid('event', GROUP_ID, OTHER_BILL, '2027-01-31'),
      occurrenceUuid('event', GROUP_ID, BILL, '2027-02-28'),
    ]);
    expect(ids.size).toBe(5);
  });

  it('sort by run date for one bill', () => {
    const dates = ['2027-01-31', '2027-02-28', '2027-03-31', '2028-02-29', '2100-12-31'];
    const ids = dates.map((d) => occurrenceUuid('event', GROUP_ID, BILL, d));
    expect([...ids].sort()).toEqual(ids);
    expect(isUuidV7(ids[0])).toBe(true);
    expect(isUuidV7(occurrenceUuid('event', GROUP_ID, BILL, '2000-01-01'))).toBe(true);
  });

  it('property: valid UUIDv7, no collisions over many runs', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 36_000 }), { minLength: 1, maxLength: 300 }),
        fc.integer({ min: 1, max: 1000 }),
        (offsets, bill) => {
          const billId = uid(KIND.entity, bill);
          const ids = offsets.map((o) => {
            const date = new Date(Date.UTC(2000, 0, 1 + o)).toISOString().slice(0, 10);
            return occurrenceUuid('event', GROUP_ID, billId, date);
          });
          for (const id of ids) expect(isUuidV7(id)).toBe(true);
          expect(new Set(ids).size).toBe(ids.length);
        },
      ),
      fcParams({ numRuns: 50 }),
    );
  });
});
