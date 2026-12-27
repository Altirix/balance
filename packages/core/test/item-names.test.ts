import { describe, expect, it } from 'vitest';
import {
  itemNameIdFor,
  keepsPrinted,
  knownNames,
  liveItemNames,
  printedKey,
  readableName,
} from '../src/receipt';
import { body } from './projection/builders';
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
