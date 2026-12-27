import { describe, expect, it } from 'vitest';
import {
  itemNameIdFor,
  keepsPrinted,
  knownNames,
  liveItemNames,
  printedKey,
  readableName,
  unnamedPrints,
} from '../src/receipt';
import { body, expensePayload, flatGroup, KIND, uid } from './projection/builders';
import { richGroup } from './projection/fixture';

const nothingKnown = new Map<string, string>();

describe('a readable name for what a receipt prints', () => {
  it.each([
    ['CHKN BRST FILLET 1KG', 'Chicken breast fillet 1kg'],
    ['SEMI SKM MLK 2L', 'Semi skimmed milk 2L'],
    ['GRK STYLE YOG', 'Greek style yogurt'],
    ['HEINZ BKD BNS 4PK', 'Heinz baked beans 4pk'],
    ['WHT BRD', 'White bread'],
    ['403229 CHKN THGH', 'Chicken thigh'],
    ['RSPBRYS', 'Raspberries'],
  ])('spells %s out as %s', (printed, name) => {
    expect(readableName(printed, nothingKnown)).toBe(name);
  });

  it.each(['KS TWL 12PK', 'FLAMIN CHKN', 'STK'])(
    'gives none for %s, where a word is not known for sure',
    (printed) => {
      expect(readableName(printed, nothingKnown)).toBeNull();
    },
  );

  it.each(['LATTE', 'Cheddar 500g'])('gives none for %s, which reads well already', (printed) => {
    expect(readableName(printed, nothingKnown)).toBeNull();
  });

  it("takes the group's own name before the rules", () => {
    const known = new Map([[printedKey('chkn brst'), 'Sunday chicken']]);

    expect(readableName('CHKN  BRST', known)).toBe('Sunday chicken');
  });
});

describe('the printed name beside a readable one', () => {
  it.each([
    ['CHKN BRST', 'Chicken breast', true],
    ['KS TWL 12PK', 'Paper towels', true],
    ['LATTE', 'Latte', false],
    ['Crolssant', 'Croissant', false],
  ])('%s called %s: %s', (printed, name, kept) => {
    expect(keepsPrinted(printed, name)).toBe(kept);
  });
});

describe("the group's own item names", () => {
  const named = (printed: string, name: string) =>
    body('item_name.set', { printed_name: printed, name });

  it('find a name however the print is spaced or cased', () => {
    const { log } = richGroup();
    log.add(itemNameIdFor(log.state, 'KS TWL'), named('KS TWL', 'Paper towels'));

    expect(readableName('ks  twl', knownNames(log.state))).toBe('Paper towels');
    expect(itemNameIdFor(log.state, 'Ks Twl')).toBe(itemNameIdFor(log.state, 'KS TWL'));
  });

  it('leave a removed name out, until it is set again', () => {
    const { log } = richGroup();
    const id = itemNameIdFor(log.state, 'KS TWL');
    log.add(id, named('KS TWL', 'Paper towels'));
    log.add(id, body('item_name.cleared'));
    expect(liveItemNames(log.state)).toEqual([]);

    log.add(id, named('KS TWL', 'Kitchen roll'));
    expect(liveItemNames(log.state).map((r) => r.data.name)).toEqual(['Kitchen roll']);
  });

  it('refuse to move a name to another print', () => {
    const { log } = richGroup();
    const id = itemNameIdFor(log.state, 'KS TWL');
    log.add(id, named('KS TWL', 'Paper towels'));

    expect(() => log.add(id, named('GRK YOG', 'Greek yogurt'))).toThrow('I31');
  });
});

describe('the shorthand names that nobody has named yet', () => {
  /** A group with two receipts: the older one first, then a newer one with the same towels. */
  function twoReceipts() {
    const { log, ana } = flatGroup();
    const receipt = (n: number, title: string, expense_date: string, labels: string[]) =>
      log.add(
        uid(KIND.entity, 500 + n),
        body(
          'expense.created',
          expensePayload(labels.length * 100, ana, [[ana, labels.length * 100]], {
            title,
            expense_date,
            items: labels.map((label, i) => ({
              id: uid(KIND.item, n * 10 + i),
              kind: 'item',
              label,
              amount: 100,
              assignee_ids: [],
            })),
          }),
        ),
      );
    receipt(1, 'Old shop', '2026-02-01', ['KS TWL', 'FLAMIN CHKN', 'WHT BRD', 'Milk']);
    receipt(2, 'New shop', '2026-03-01', ['KS TWL', 'KS TWL']);
    return log;
  }

  it('are listed once, with the newest receipt that has them', () => {
    expect(unnamedPrints(twoReceipts().state)).toEqual([
      { printed: 'KS TWL', expense: { title: 'New shop', date: '2026-03-01' } },
      { printed: 'FLAMIN CHKN', expense: { title: 'Old shop', date: '2026-02-01' } },
    ]);
  });

  it('leave out what the group has named and what a deleted expense had', () => {
    const log = twoReceipts();
    log.add(
      itemNameIdFor(log.state, 'KS TWL'),
      body('item_name.set', { printed_name: 'KS TWL', name: 'Paper towels' }),
    );
    expect(unnamedPrints(log.state).map((x) => x.printed)).toEqual(['FLAMIN CHKN']);

    log.add(uid(KIND.entity, 501), body('expense.deleted'));
    expect(unnamedPrints(log.state)).toEqual([]);
  });
});
