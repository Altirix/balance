import { describe, expect, it } from 'vitest';
import { ClientEvent, EVENT_TYPES, MAX_RECEIPT_FEES, StoredEvent, newId } from '../src/index';
import { ids, samples } from './fixtures';

function envelope(type: string, entityType: string, payload: unknown) {
  return {
    id: newId(),
    group_id: ids.group,
    type,
    entity_type: entityType,
    entity_id: newId(),
    base_version: type.endsWith('.created') ? 0 : 1,
    author_kind: 'member',
    author_member_id: ids.ana,
    device_id: 'dA-0123456789',
    batch_id: null,
    client_ts: '2026-01-05T10:00:00.000Z',
    schema_version: 1,
    payload,
  };
}

describe('event catalogue', () => {
  it('lists 38 event types, all unique, with a sample for each', () => {
    expect(EVENT_TYPES).toHaveLength(38);
    expect(new Set(EVENT_TYPES).size).toBe(38);
    expect(Object.keys(samples).sort()).toEqual([...EVENT_TYPES].sort());
  });

  for (const [type, sample] of Object.entries(samples)) {
    describe(type, () => {
      it('accepts a valid payload', () => {
        const result = ClientEvent.safeParse(envelope(type, sample.entity_type, sample.valid));
        expect(result.error?.issues ?? []).toEqual([]);
        expect(result.data?.type).toBe(type);
      });

      sample.invalid.forEach((payload, i) => {
        it(`rejects invalid payload ${i + 1}`, () => {
          expect(ClientEvent.safeParse(envelope(type, sample.entity_type, payload)).success).toBe(
            false,
          );
        });
      });

      it('rejects a wrong entity type', () => {
        const wrong =
          type === 'entity.rolled_back'
            ? 'batch'
            : sample.entity_type === 'settlement'
              ? 'preset'
              : 'settlement';
        expect(ClientEvent.safeParse(envelope(type, wrong, sample.valid)).success).toBe(false);
      });
    });
  }

  it('accepts a budget for one category', () => {
    const payload = { category_id: ids.category, amount: 12_000 };
    expect(ClientEvent.safeParse(envelope('budget.set', 'budget', payload)).success).toBe(true);
  });

  it('rejects an unknown event type', () => {
    expect(ClientEvent.safeParse(envelope('expense.exploded', 'expense', {})).success).toBe(false);
  });
});

describe('split inputs', () => {
  const base = samples['expense.created']!.valid as Record<string, unknown>;
  const withSplit = (split: unknown) => envelope('expense.created', 'expense', { ...base, split });

  it('accepts an item split and defaults assignee weight to 1', () => {
    const result = ClientEvent.parse(
      withSplit({
        method: 'item',
        inputs: {
          items: [{ item_id: ids.item1, price: 1800, assignees: [{ member_id: ids.ana }] }],
          discount: 0,
          tax: 490,
          tax_included: false,
          tip: 0,
        },
      }),
    );
    expect(result.type === 'expense.created' && result.payload.split.method).toBe('item');
    if (result.type === 'expense.created' && result.payload.split.method === 'item') {
      expect(result.payload.split.inputs.items[0]?.assignees[0]?.weight).toBe(1);
    }
  });

  it('accepts an open receipt line: no assignee, a negative price, a quantity, a service charge', () => {
    const split = {
      method: 'item',
      inputs: {
        items: [
          { item_id: ids.item1, price: 1800, quantity: 3, assignees: [] },
          { item_id: ids.item2, price: -200, assignees: [{ member_id: ids.ana }] },
        ],
        discount: 0,
        tax: 0,
        tax_included: false,
        service: 150,
        tip: 0,
      },
    };
    expect(ClientEvent.safeParse(withSplit(split)).error?.issues ?? []).toEqual([]);
  });

  it('rejects a duplicate assignee, a quantity of 0, and a negative service charge', () => {
    const line = (extra: Record<string, unknown>) => ({
      method: 'item',
      inputs: {
        items: [{ item_id: ids.item1, price: 1800, assignees: [], ...extra }],
        discount: 0,
        tax: 0,
        tax_included: false,
        tip: 0,
      },
    });
    const dup = line({ assignees: [{ member_id: ids.ana }, { member_id: ids.ana }] });
    const zeroQuantity = line({ quantity: 0 });
    const negativeService = { ...line({}), inputs: { ...line({}).inputs, service: -1 } };
    for (const split of [dup, zeroQuantity, negativeService]) {
      expect(ClientEvent.safeParse(withSplit(split)).success).toBe(false);
    }
  });

  it('accepts named fees, and refuses them beside a service charge, empty, or over the limit', () => {
    const receipt = (extra: Record<string, unknown>) => ({
      method: 'item',
      inputs: {
        items: [{ item_id: ids.item1, price: 1800, assignees: [{ member_id: ids.ana }] }],
        discount: 0,
        tax: 0,
        tax_included: false,
        tip: 0,
        ...extra,
      },
    });
    const delivery = { name: 'Delivery', amount: 300, split: { mode: 'equal' } };
    const service = { amount: 150, split: { mode: 'member', member_id: ids.ana } };
    const fees = receipt({ fees: [delivery, service], service: 0 });
    expect(ClientEvent.safeParse(withSplit(fees)).error?.issues ?? []).toEqual([]);
    const refused = [
      receipt({ fees: [delivery], service: 100 }),
      receipt({ fees: [delivery], service_split: { mode: 'equal' } }),
      receipt({ fees: [] }),
      receipt({ fees: Array.from({ length: MAX_RECEIPT_FEES + 1 }, () => delivery) }),
      receipt({ fees: [{ ...delivery, amount: 0 }] }),
      receipt({ fees: [{ amount: 300 }] }),
      receipt({ fees: [{ ...delivery, name: '' }] }),
    ];
    for (const split of refused) {
      expect(ClientEvent.safeParse(withSplit(split)).success).toBe(false);
    }
  });

  it('rejects a duplicate participant and a negative weight', () => {
    const dup = {
      method: 'equal',
      inputs: { participants: [{ member_id: ids.ana }, { member_id: ids.ana }] },
    };
    const neg = {
      method: 'weight',
      inputs: { participants: [{ member_id: ids.ana, thousandths: -1 }] },
    };
    expect(ClientEvent.safeParse(withSplit(dup)).success).toBe(false);
    expect(ClientEvent.safeParse(withSplit(neg)).success).toBe(false);
  });
});

describe('envelope', () => {
  const valid = envelope('settlement.created', 'settlement', samples['settlement.created']!.valid);

  it('round-trips a client event through JSON', () => {
    const parsed = ClientEvent.parse(valid);
    expect(ClientEvent.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    expect(parsed).toEqual(valid);
  });

  it('round-trips a stored event through JSON', () => {
    const stored = {
      ...valid,
      seq: 7,
      entity_version: 1,
      conflict: false,
      server_ts: '2026-01-05T10:00:01.000Z',
    };
    const parsed = StoredEvent.parse(stored);
    expect(parsed).toEqual(stored);
    expect(StoredEvent.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  it('rejects server fields on a client event', () => {
    expect(ClientEvent.safeParse({ ...valid, seq: 1 }).success).toBe(false);
    expect(ClientEvent.safeParse({ ...valid, conflict: false }).success).toBe(false);
  });

  it('rejects a stored event without seq or with seq 0', () => {
    const stored = { ...valid, entity_version: 1, conflict: false, server_ts: valid.client_ts };
    expect(StoredEvent.safeParse(stored).success).toBe(false);
    expect(StoredEvent.safeParse({ ...stored, seq: 0 }).success).toBe(false);
  });

  it('accepts a system author with device "system" and no member', () => {
    const sys = { ...valid, author_kind: 'system', author_member_id: null, device_id: 'system' };
    expect(ClientEvent.safeParse(sys).success).toBe(true);
  });

  it('rejects inconsistent authors', () => {
    expect(ClientEvent.safeParse({ ...valid, author_member_id: null }).success).toBe(false);
    expect(ClientEvent.safeParse({ ...valid, author_kind: 'system' }).success).toBe(false);
    expect(
      ClientEvent.safeParse({ ...valid, author_kind: 'system', author_member_id: null }).success,
    ).toBe(false);
    expect(ClientEvent.safeParse({ ...valid, author_kind: 'bot' }).success).toBe(false);
  });

  it('rejects a create event with base_version above 0', () => {
    expect(ClientEvent.safeParse({ ...valid, base_version: 1 }).success).toBe(false);
  });

  it('rejects a non-UTC timestamp and a non-v7 event ID', () => {
    expect(
      ClientEvent.safeParse({ ...valid, client_ts: '2026-01-05T10:00:00+01:00' }).success,
    ).toBe(false);
    expect(
      ClientEvent.safeParse({ ...valid, id: '0189dcd5-5311-4d40-8db0-9496a2eef37b' }).success,
    ).toBe(false);
  });
});
