import {
  buildReceiptExpense,
  receiptDraftFromScan,
  type ReceiptDraft,
  type ReceiptScanInput,
} from '@balance/core';
import {
  categoryById,
  newId,
  type ExpenseCreatedPayload,
  type ServiceSplit,
} from '@balance/schema';
import { addExpense } from '../src/features/expenses/data';
import { world } from './world';

/** A dinner: four lines, tax, service, and a tip. 29.00 of items, 33.50 in all. */
export const DINNER_SCAN: ReceiptScanInput = {
  currency: 'GBP',
  items: [
    { name: 'Pizza', quantity: 1, line_minor: 1200 },
    { name: 'Beer', quantity: 3, line_minor: 900 },
    { name: 'Salad', quantity: 1, line_minor: 600 },
    { name: 'Water', quantity: 1, line_minor: 200 },
  ],
  tax_minor: 100,
  service_minor: 150,
  tip_minor: 200,
};

const LABELS = {
  unnamedItem: 'Item',
  discount: 'Discount',
  tax: 'Tax',
  service: 'Service',
  tip: 'Tip',
};

/** Item IDs by line name, in the order of the scan. */
type LineIds = Record<string, string>;

/** Who is on which line: names of lines to lists of `[memberId, weight]`. */
export type Assignment = Record<string, readonly (readonly [string, number])[]>;

export interface ReceiptPayload {
  payload: ExpenseCreatedPayload;
  lineIds: LineIds;
  draft: ReceiptDraft;
}

/** An `expense.created` payload of a receipt, open unless every line is in `assigned`. */
export function receiptPayload(options: {
  payer: string;
  title?: string;
  date?: string;
  scan?: ReceiptScanInput;
  assigned?: Assignment;
  /** Keep negative scan lines as discount lines that members assign. */
  negativeLines?: 'discount' | 'lines';
  /** How the service charge is split. Absent: in proportion. */
  serviceSplit?: ServiceSplit;
}): ReceiptPayload {
  const scan = options.scan ?? DINNER_SCAN;
  const base = receiptDraftFromScan(scan, {
    newItemId: newId,
    ...(options.negativeLines === undefined ? {} : { negativeLines: options.negativeLines }),
  });
  const lineIds: LineIds = {};
  const draft: ReceiptDraft = {
    ...base,
    ...(options.serviceSplit === undefined ? {} : { service_split: options.serviceSplit }),
    lines: base.lines.map((line, i) => {
      const name = scan.items[i]?.name ?? `Item ${i + 1}`;
      lineIds[name] = line.item_id;
      const who = options.assigned?.[name] ?? [];
      return {
        ...line,
        assignees: who.map(([member_id, weight]) => ({
          member_id: member_id as never,
          weight,
        })),
      };
    }),
  };
  const payload = buildReceiptExpense(draft, {
    title: options.title ?? 'Dinner',
    expenseDate: options.date ?? '2025-11-01',
    categoryId: categoryById('food').entityId as never,
    payers: options.payer as never,
    baseCurrency: 'GBP',
    labels: LABELS,
    newItemId: newId,
  });
  return { payload, lineIds, draft };
}

/**
 * The seeded group (Ana, Ben, Chloe, and Dan who joins on 2025-10-15) with one receipt saved by
 * Ana through the outbox. This device is Ana.
 */
export async function seedReceipt(
  options: {
    title?: string;
    /** Who is on which line. A function gets the member IDs of the seeded group. */
    assigned?:
      Assignment | ((g: { ana: string; ben: string; chloe: string; dan: string }) => Assignment);
    date?: string;
    scan?: ReceiptScanInput;
    /** How the service charge is split. A function gets the member IDs of the seeded group. */
    serviceSplit?:
      | ServiceSplit
      | ((g: { ana: string; ben: string; chloe: string; dan: string }) => ServiceSplit);
  } = {},
) {
  const g = await world().member('Dan', { joined: '2025-10-15' }).save();
  const { assigned, serviceSplit, ...rest } = options;
  const built = receiptPayload({
    payer: g.ana,
    ...rest,
    ...(serviceSplit === undefined
      ? {}
      : { serviceSplit: typeof serviceSplit === 'function' ? serviceSplit(g) : serviceSplit }),
    ...(assigned === undefined
      ? {}
      : { assigned: typeof assigned === 'function' ? assigned(g) : assigned }),
  });
  const event = await addExpense({ groupId: g.groupId, memberId: g.ana }, built.payload);
  return { ...g, expenseId: event.entity_id, lineIds: built.lineIds, payload: built.payload };
}
