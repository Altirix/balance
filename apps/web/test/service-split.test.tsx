import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newId, type ServiceSplit } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { buildExpensePayload, draftFromExpense } from '../src/features/expenses/expense-draft';
import {
  chooseServiceMode,
  hasServiceCharge,
  restoreServiceSplit,
  serviceSplitProblem,
} from '../src/features/expenses/service-split';
import {
  evaluateSplit,
  newItemLine,
  newSplitDraft,
  type SplitDraft,
} from '../src/features/expenses/split-draft';
import { serviceRow } from '../src/features/receipt-assign/extras';
import { en } from '../src/i18n/en';
import { addExtra, chooseFor, openEmptyItemEditor, typeItem } from './item-editor-support';
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { receiptPayload } from './receipt-support';

afterEach(resetAll);

const e = en.expenses;
const ss = e.serviceSplit;

/** Ana had 30.00 and Ben had 10.00, with a 4.00 fee (04 Algorithms 3.16). */
function order(
  ana: string,
  ben: string,
  rule: ServiceSplit = { mode: 'proportional' },
  service = '4.00',
): SplitDraft {
  return {
    ...newSplitDraft([ana, ben]),
    method: 'item',
    items: {
      lines: [
        { ...newItemLine('Pizza'), price: '30.00', assignees: [ana] },
        { ...newItemLine('Salad'), price: '10.00', assignees: [ben] },
      ],
      discount: '',
      tax: '',
      taxIncluded: false,
      tip: '',
      fees: [{ id: newId(), name: '', amount: service, split: rule }],
    },
  };
}

const ctx = (ids: string[]) => ({
  total: null,
  refund: false,
  currency: 'GBP',
  groupMemberIds: ids,
});

function owes(draft: SplitDraft, ids: string[]): Record<string, number> {
  const ev = evaluateSplit(draft, ctx(ids));
  expect(ev.valid).toBe(true);
  return Object.fromEntries((ev.shares ?? []).map((s) => [s.member_id, s.amount]));
}

/** The stored fees of a draft's split. */
function feesOf(draft: SplitDraft, ids: string[]) {
  const split = evaluateSplit(draft, ctx(ids)).split;
  return split?.method === 'item' ? split.inputs.fees : undefined;
}

describe('fees in the item split draft', () => {
  const ana = newId();
  const ben = newId();
  const cleo = newId();
  const ids = [ana, ben, cleo];

  it('in proportion by default: 3.00 and 1.00 of the fee, written as one unnamed fee', () => {
    expect(owes(order(ana, ben), ids)).toEqual({ [ana]: 3300, [ben]: 1100 });
    expect(feesOf(order(ana, ben), ids)).toEqual([
      { amount: 400, split: { mode: 'proportional' } },
    ]);
  });

  it('equally: 2.00 each', () => {
    expect(owes(order(ana, ben, { mode: 'equal' }), ids)).toEqual({ [ana]: 3200, [ben]: 1200 });
  });

  it('one person: the fee goes to a member with no item', () => {
    const rule: ServiceSplit = { mode: 'member', member_id: cleo as never };
    expect(owes(order(ana, ben, rule), ids)).toEqual({ [ana]: 3000, [ben]: 1000, [cleo]: 400 });
  });

  it('with no amount the fee is not written', () => {
    expect(feesOf(order(ana, ben, { mode: 'equal' }, ''), ids)).toBeUndefined();
  });

  it('several named fees, each split by its own rule, in order', () => {
    const draft = order(ana, ben);
    const delivery = { id: newId(), name: ' Delivery ', amount: '2.00', split: { mode: 'equal' } };
    const items = { ...draft.items, fees: [...(draft.items.fees ?? []), delivery] };
    const both = { ...draft, items } as SplitDraft;
    expect(feesOf(both, ids)).toEqual([
      { amount: 400, split: { mode: 'proportional' } },
      { name: 'Delivery', amount: 200, split: { mode: 'equal' } },
    ]);
    expect(owes(both, ids)).toEqual({ [ana]: 3400, [ben]: 1200 });
  });

  it('marks a fee whose amount does not read or whose name is too long', () => {
    const draft = order(ana, ben, undefined, 'x');
    const [fee] = draft.items.fees ?? [];
    const ev = evaluateSplit(draft, ctx(ids));
    expect(ev.split).toBeNull();
    expect(ev.itemErrors.fees[fee?.id ?? '']).toEqual({ name: null, amount: true });
    const long = { ...draft.items, fees: [{ ...fee!, amount: '1', name: 'x'.repeat(201) }] };
    const named = evaluateSplit({ ...draft, items: long }, ctx(ids));
    expect(named.itemErrors.fees[fee?.id ?? '']?.name).not.toBeNull();
  });

  it('refuses a fee payer outside the group', () => {
    const rule: ServiceSplit = { mode: 'member', member_id: newId() as never };
    expect(evaluateSplit(order(ana, ben, rule), ctx(ids)).error).toBe('UNKNOWN_MEMBER');
  });

  it('helpers: mode taps, the fallback member, restore, and the checks', () => {
    const one = chooseServiceMode({ mode: 'equal' }, 'member', ben);
    expect(one).toEqual({ mode: 'member', member_id: ben });
    expect(chooseServiceMode(one, 'member', ana)).toEqual(one);
    expect(chooseServiceMode(one, 'equal', ana)).toEqual({ mode: 'equal' });
    expect(restoreServiceSplit(undefined)).toEqual({ mode: 'proportional' });
    expect(restoreServiceSplit({ mode: 'half' })).toEqual({ mode: 'proportional' });
    expect(restoreServiceSplit(one)).toEqual(one);
    expect(serviceSplitProblem(one, 400, [ana])).toBe(true);
    expect(serviceSplitProblem(one, 0, [ana])).toBe(false);
    expect(serviceSplitProblem(one, 400, [ana, ben])).toBe(false);
    expect(hasServiceCharge('4.00', 'GBP')).toBe(true);
    expect(hasServiceCharge('0', 'GBP')).toBe(false);
    expect(hasServiceCharge('x', 'GBP')).toBe(false);
  });

  it('the assign screen names a fee row by its name, else by its rule', () => {
    const nameOf = (id: string) => (id === ben ? 'Ben' : '?');
    const plain = 'Service charge';
    const row = (split: ServiceSplit, name?: string) =>
      serviceRow({ split, ...(name === undefined ? {} : { name }) }, plain, ss, nameOf);
    expect(row({ mode: 'proportional' })).toEqual({ label: plain, ownRule: false });
    expect(row({ mode: 'equal' })).toEqual({ label: ss.rowEqual, ownRule: true });
    expect(row({ mode: 'member', member_id: ben as never })).toEqual({
      label: ss.rowMember('Ben'),
      ownRule: true,
    });
    expect(row({ mode: 'equal' }, 'Delivery')).toEqual({ label: 'Delivery', ownRule: true });
  });
});

describe('editing a saved receipt', () => {
  it('opens an old service charge as one unnamed fee and saves it as a fee, with the same shares', async () => {
    const g = await seedWithDan();
    const old = receiptPayload({
      payer: g.ana,
      serviceSplit: { mode: 'equal' },
      assigned: {
        Pizza: [[g.ben, 1]],
        Beer: [[g.ana, 1]],
        Salad: [[g.ben, 1]],
        Water: [[g.ana, 1]],
      },
    }).payload;
    if (old.split.method !== 'item') throw new Error('item split expected');
    expect(old.split.inputs.service).toBe(150);
    const draft = draftFromExpense(old, 'GBP');
    expect(draft.split.items.fees).toEqual([
      { id: expect.any(String), name: '', amount: '1.50', split: { mode: 'equal' } },
    ]);
    const again = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: [g.ana, g.ben, g.chloe, g.dan],
    });
    if (again.split.method !== 'item') throw new Error('item split expected');
    expect(again.split.inputs.fees).toEqual([{ amount: 150, split: { mode: 'equal' } }]);
    expect('service' in again.split.inputs).toBe(false);
    expect(again.shares).toEqual(old.shares);
  });

  it('keeps the choice, and can change it', async () => {
    const g = await seedWithDan();
    const exp = { currency: 'GBP', groupMemberIds: [g.ana, g.ben, g.chloe, g.dan] };
    const start = draftFromExpense(receiptPayload({ payer: g.ana }).payload, 'GBP');
    const saved = buildExpensePayload(
      { ...start, amount: '44.00', split: order(g.ana, g.ben, { mode: 'equal' }) },
      exp,
    );
    if (saved.split.method !== 'item') throw new Error('item split expected');
    expect(saved.split.inputs.fees).toEqual([{ amount: 400, split: { mode: 'equal' } }]);

    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.split.items.fees?.map((f) => f.split)).toEqual([{ mode: 'equal' }]);
    const again = buildExpensePayload(draft, exp);
    expect(again.split).toEqual(saved.split);
    expect(again.shares).toEqual(saved.shares);

    const rule: ServiceSplit = { mode: 'member', member_id: g.dan as never };
    const fees = (draft.split.items.fees ?? []).map((f) => ({ ...f, split: rule }));
    const changed = buildExpensePayload(
      { ...draft, split: { ...draft.split, items: { ...draft.split.items, fees } } },
      exp,
    );
    if (changed.split.method !== 'item') throw new Error('item split expected');
    expect(changed.split.inputs.fees?.[0]?.split).toEqual(rule);
    expect(Object.fromEntries(changed.shares.map((s) => [s.member_id, s.amount]))).toEqual({
      [g.ana]: 3000,
      [g.ben]: 1000,
      [g.dan]: 400,
    });
    // The fee payer is listed in the split editor when the expense is edited again.
    expect(draftFromExpense(changed, 'GBP').split.included).toContain(g.dan);
  });
});

describe('the service split control in Assign items', () => {
  it('shows with a service charge, moves the amounts each member owes, and saves the choice', async () => {
    const user = userEvent.setup();
    const g = await openEmptyItemEditor(user);
    await typeItem('Pizza', '30.00', user);
    await typeItem('Salad', '10.00', user);
    await chooseFor('Ana', user);
    await user.click(screen.getByRole('button', { name: /^Pizza, / }));
    await chooseFor('Ben', user);
    await user.click(screen.getByRole('button', { name: /^Salad, / }));

    // No service charge yet: no choice.
    const it = en.sheets.items;
    expect(screen.queryByRole('group', { name: it.splitIt })).toBeNull();
    await addExtra('service', '4.00', user);
    const group = screen.getByRole('group', { name: it.splitIt });
    const mode = (m: keyof typeof it.serviceModes) =>
      within(group).getByRole('button', { name: it.serviceModes[m] });
    expect(mode('proportional')).toHaveAttribute('aria-pressed', 'true');
    // 4.00 is 10% of the items.
    expect(screen.getByLabelText(it.rateLabel)).toHaveValue('10');

    // The line above Done: what Ben has, with his part of the service charge.
    const bens = () => screen.getByRole('status', { name: it.summary }).textContent;
    expect(bens()).toBe('Ben’s items £\u202f11.00');

    await user.click(mode('equal'));
    expect(mode('equal')).toHaveAttribute('aria-pressed', 'true');
    expect(bens()).toBe('Ben’s items £\u202f12.00');

    await user.click(mode('member'));
    await user.click(screen.getByRole('radio', { name: 'Chloe' }));
    expect(bens()).toBe('Ben’s items £\u202f10.00');
    // The charge sheet closes on its Done; the list's Done is under it.
    const sheet = screen.getByRole('dialog', { name: it.charge });
    await user.click(within(sheet).getByRole('button', { name: en.common.done }));

    await user.click(screen.getByRole('button', { name: en.sheets.items.done }));
    const rows = within(await screen.findByRole('list', { name: en.sheets.items.rows }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(rows).toEqual([
      'Ana1 item + share of tax and tip£\u202f30.00',
      'Ben1 item + share of tax and tip£\u202f10.00',
      'Chloe£\u202f4.00',
    ]);
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created' || event.payload.split.method !== 'item') {
      throw new Error('item expense expected');
    }
    expect(event.payload.split.inputs.fees).toEqual([
      { amount: 400, split: { mode: 'member', member_id: g.chloe } },
    ]);
    expect(event.payload.shares.map((s) => [s.member_id, s.amount]).sort()).toEqual(
      [
        [g.ana, 3000],
        [g.ben, 1000],
        [g.chloe, 400],
      ].sort(),
    );
  });
});
