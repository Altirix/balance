import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter } from 'react-router-dom';
import { newId, type ServiceSplit } from '@balance/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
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
import { outboxEvents, seedWithDan } from './expenses-support';
import { resetAll } from './helpers';
import { receiptPayload } from './receipt-support';

afterEach(resetAll);

const e = en.expenses;
const ss = e.serviceSplit;

/** Ana had 30.00 and Ben had 10.00, with a 4.00 service charge (04 Algorithms 3.16). */
function order(ana: string, ben: string, rule?: ServiceSplit, service = '4.00'): SplitDraft {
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
      service,
      ...(rule === undefined ? {} : { serviceSplit: rule }),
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

describe('service split choice in the item split draft', () => {
  const ana = newId();
  const ben = newId();
  const cleo = newId();
  const ids = [ana, ben, cleo];

  it('in proportion by default: 3.00 and 1.00 of the fee, and no field is written', () => {
    expect(owes(order(ana, ben), ids)).toEqual({ [ana]: 3300, [ben]: 1100 });
    const ev = evaluateSplit(order(ana, ben, { mode: 'proportional' }), ctx(ids));
    expect(ev.split?.method === 'item' && 'service_split' in ev.split.inputs).toBe(false);
  });

  it('equally: 2.00 each', () => {
    expect(owes(order(ana, ben, { mode: 'equal' }), ids)).toEqual({ [ana]: 3200, [ben]: 1200 });
  });

  it('one person: the fee goes to a member with no item', () => {
    const rule: ServiceSplit = { mode: 'member', member_id: cleo as never };
    expect(owes(order(ana, ben, rule), ids)).toEqual({ [ana]: 3000, [ben]: 1000, [cleo]: 400 });
  });

  it('with no fee the choice is not written', () => {
    const ev = evaluateSplit(order(ana, ben, { mode: 'equal' }, ''), ctx(ids));
    expect(ev.split?.method === 'item' && 'service_split' in ev.split.inputs).toBe(false);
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

  it('the assign screen names the rule on the service row', () => {
    const nameOf = (id: string) => (id === ben ? 'Ben' : '?');
    const plain = 'Service charge';
    expect(serviceRow({}, plain, ss, nameOf)).toEqual({ label: plain, ownRule: false });
    expect(serviceRow({ service_split: { mode: 'equal' } }, plain, ss, nameOf)).toEqual({
      label: ss.rowEqual,
      ownRule: true,
    });
    expect(
      serviceRow({ service_split: { mode: 'member', member_id: ben as never } }, plain, ss, nameOf),
    ).toEqual({ label: ss.rowMember('Ben'), ownRule: true });
  });
});

describe('editing a saved receipt', () => {
  it('keeps the choice, and can change it', async () => {
    const g = await seedWithDan();
    const exp = { currency: 'GBP', groupMemberIds: [g.ana, g.ben, g.chloe, g.dan] };
    const start = draftFromExpense(receiptPayload({ payer: g.ana }).payload, 'GBP');
    const saved = buildExpensePayload(
      { ...start, amount: '44.00', split: order(g.ana, g.ben, { mode: 'equal' }) },
      exp,
    );
    if (saved.split.method !== 'item') throw new Error('item split expected');
    expect(saved.split.inputs.service_split).toEqual({ mode: 'equal' });

    const draft = draftFromExpense(saved, 'GBP');
    expect(draft.split.items.serviceSplit).toEqual({ mode: 'equal' });
    const again = buildExpensePayload(draft, exp);
    expect(again.split).toEqual(saved.split);
    expect(again.shares).toEqual(saved.shares);

    const rule: ServiceSplit = { mode: 'member', member_id: g.dan as never };
    const changed = buildExpensePayload(
      { ...draft, split: { ...draft.split, items: { ...draft.split.items, serviceSplit: rule } } },
      exp,
    );
    if (changed.split.method !== 'item') throw new Error('item split expected');
    expect(changed.split.inputs.service_split).toEqual(rule);
    expect(Object.fromEntries(changed.shares.map((s) => [s.member_id, s.amount]))).toEqual({
      [g.ana]: 3000,
      [g.ben]: 1000,
      [g.dan]: 400,
    });
    // The fee payer is listed in the split editor when the expense is edited again.
    expect(draftFromExpense(changed, 'GBP').split.included).toContain(g.dan);
  });
});

describe('the service split control in the item editor', () => {
  it('shows with a service charge, moves the amounts each member owes, and saves the choice', async () => {
    const g = await seedWithDan();
    const router = createMemoryRouter(routes, { initialEntries: ['/group/add'] });
    render(<App router={router} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(e.form.description), 'Takeaway');
    await user.click(screen.getByRole('button', { name: e.form.splitEditLabel }));
    await user.click(screen.getByRole('tab', { name: e.methods.item }));
    for (const [name, price] of [
      ['Pizza', '30.00'],
      ['Salad', '10.00'],
    ] as const) {
      await user.click(screen.getByRole('button', { name: e.items.add }));
      await user.type(screen.getByLabelText(e.items.name), name);
      await user.type(screen.getByLabelText(e.items.price), price);
      await user.click(screen.getByRole('button', { name: e.items.done(name) }));
    }
    await user.click(screen.getByRole('button', { name: 'Ana' }));
    await user.click(screen.getByRole('button', { name: /^Pizza, / }));
    await user.click(screen.getByRole('button', { name: 'Ben' }));
    await user.click(screen.getByRole('button', { name: /^Salad, / }));

    // No service charge yet: no choice.
    expect(screen.queryByRole('radiogroup', { name: ss.legend })).toBeNull();
    await user.type(screen.getByLabelText(e.items.service), '4.00');
    const group = screen.getByRole('radiogroup', { name: ss.legend });
    const radio = (mode: keyof typeof ss.modes) =>
      within(group).getByRole('radio', { name: ss.modes[mode] });
    expect(radio('proportional')).toBeChecked();

    const owed = () => {
      const list = screen.getByRole('heading', { name: e.items.owes }).parentElement as HTMLElement;
      return within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent);
    };
    expect(owed()).toEqual(['Ana£33.00', 'Ben£11.00', `${e.items.receiptTotal}£44.00`]);

    await user.click(radio('equal'));
    expect(radio('equal')).toBeChecked();
    expect(owed()).toEqual(['Ana£32.00', 'Ben£12.00', `${e.items.receiptTotal}£44.00`]);

    // The keyboard moves between the choices too.
    radio('equal').focus();
    await user.keyboard('{ArrowRight}');
    expect(radio('member')).toBeChecked();
    await user.selectOptions(screen.getByLabelText(ss.member), 'Chloe');
    expect(owed()).toEqual([
      'Ana£30.00',
      'Ben£10.00',
      'Chloe£4.00',
      `${e.items.receiptTotal}£44.00`,
    ]);

    await user.click(screen.getByRole('button', { name: e.split.apply }));
    await user.click(await screen.findByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created' || event.payload.split.method !== 'item') {
      throw new Error('item expense expected');
    }
    expect(event.payload.split.inputs.service_split).toEqual({
      mode: 'member',
      member_id: g.chloe,
    });
    expect(event.payload.shares.map((s) => [s.member_id, s.amount]).sort()).toEqual(
      [
        [g.ana, 3000],
        [g.ben, 1000],
        [g.chloe, 400],
      ].sort(),
    );
  });
});
