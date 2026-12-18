import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemberId, newId, type ServiceSplit } from '@balance/schema';
import { describe, expect, it } from 'vitest';
import {
  evaluateSplit,
  newItemLine,
  newSplitDraft,
  type SplitDraft,
} from '../src/features/expenses/split-draft';
import { amountAtRate, rateOf } from '../src/features/expenses/item-extras';
import { en } from '../src/i18n/en';
import { addExtra, chooseFor, openEmptyItemEditor, typeItem } from './item-editor-support';

/*
 * The tip and the receipt discount split like a fee: by item value, equally, or all to one person
 * (04 Algorithms 3.16). Tax keeps by item value, said under its amount.
 */

const it_ = en.sheets.items;

/** Ana had 30.00 and Ben had 10.00, with a 4.00 tip and discount by the given rules. */
function order(
  ana: string,
  ben: string,
  rules: { tip?: ServiceSplit; discount?: ServiceSplit },
): SplitDraft {
  return {
    ...newSplitDraft([ana, ben]),
    method: 'item',
    items: {
      lines: [
        { ...newItemLine('Pizza'), price: '30.00', assignees: [ana] },
        { ...newItemLine('Salad'), price: '10.00', assignees: [ben] },
      ],
      discount: rules.discount === undefined ? '' : '4.00',
      tax: '',
      taxIncluded: false,
      tip: rules.tip === undefined ? '' : '4.00',
      ...(rules.tip === undefined ? {} : { tipSplit: rules.tip }),
      ...(rules.discount === undefined ? {} : { discountSplit: rules.discount }),
    },
  };
}

function evaluate(draft: SplitDraft, ids: string[]) {
  const ev = evaluateSplit(draft, {
    total: null,
    refund: false,
    currency: 'GBP',
    groupMemberIds: ids,
  });
  expect(ev.valid).toBe(true);
  const owes = Object.fromEntries((ev.shares ?? []).map((s) => [s.member_id, s.amount]));
  return { owes, split: ev.split };
}

describe('tip and discount rules in the item split draft', () => {
  const ana = newId();
  const ben = newId();
  const cleo = newId();
  const ids = [ana, ben, cleo];

  it('splits a tip equally and writes its rule', () => {
    const { owes, split } = evaluate(order(ana, ben, { tip: { mode: 'equal' } }), ids);
    expect(owes).toEqual({ [ana]: 3200, [ben]: 1200 });
    expect(split?.method === 'item' && split.inputs.tip_split).toEqual({ mode: 'equal' });
  });

  it('gives a whole tip to one person with no items', () => {
    const { owes } = evaluate(
      order(ana, ben, { tip: { mode: 'member', member_id: MemberId.parse(cleo) } }),
      ids,
    );
    expect(owes).toEqual({ [ana]: 3000, [ben]: 1000, [cleo]: 400 });
  });

  it('takes a discount off equally', () => {
    const { owes, split } = evaluate(order(ana, ben, { discount: { mode: 'equal' } }), ids);
    expect(owes).toEqual({ [ana]: 2800, [ben]: 800 });
    expect(split?.method === 'item' && split.inputs.discount_split).toEqual({ mode: 'equal' });
  });

  it('writes no rule for by item value, so the receipt reads as before', () => {
    const { split } = evaluate(order(ana, ben, { tip: { mode: 'proportional' } }), ids);
    expect(split?.method === 'item' && 'tip_split' in split.inputs).toBe(false);
  });
});

describe('the rate of a tax already in the prices', () => {
  it('is on the part without the tax, both ways', () => {
    expect(rateOf(1200, 200, true)).toBe('20');
    expect(amountAtRate(1200, '20', true)).toBe(200);
    expect(rateOf(1000, 200)).toBe('20');
  });
});

describe('the charge sheet', () => {
  async function twoItems() {
    const user = userEvent.setup();
    await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    await typeItem('Salad', '10.00', user);
    await chooseFor('Ana', user);
    await user.click(screen.getByRole('button', { name: /^Pizza, / }));
    return user;
  }
  const sheet = () => within(screen.getByRole('dialog', { name: it_.charge }));

  it('lets a tip be split equally, and its row says so', async () => {
    const user = await twoItems();
    await addExtra('tip', '4.00', user);
    // The amount fills the rate in: 4.00 on 40.00 of items.
    expect(sheet().getByLabelText(it_.rateLabel)).toHaveValue('10');
    await user.click(sheet().getByRole('button', { name: it_.serviceModes.equal }));
    await user.click(sheet().getByRole('button', { name: en.common.done }));
    expect(screen.getByRole('button', { name: /^Tip/ })).toHaveTextContent(it_.serviceEqual);
  });

  it('says how tax is shared under its amount, with no row to tap', async () => {
    const user = await twoItems();
    await addExtra('tax', '4.00', user);
    expect(sheet().getByText(it_.sharedByValue)).toBeVisible();
    expect(sheet().queryByText(it_.splitIt)).toBeNull();
    // The amount fills the rate in: 4.00 on 40.00 of items.
    expect(sheet().getByLabelText(it_.rateLabel)).toHaveValue('10');
  });
});
