import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter } from '../src/app/router';
import { receiptAssignView } from '@balance/core';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { diffLines } from '../src/features/activity/lines';
import {
  buildExpensePayload,
  draftFromExpense,
  type ExpenseDraft,
} from '../src/features/expenses/expense-draft';
import { updateExpense } from '../src/features/expenses/actions';
import { evaluateSplit, draftFromSplit } from '../src/features/expenses/split-draft';
import { receiptLines, type ItemInputs } from '../src/features/receipt-assign/model';
import { lineCouponText, lineTaxText } from '../src/features/receipt-assign/line-text';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { seedCostco } from './costco-support';
import { resetAll } from './helpers';

afterEach(resetAll);

const s = en.receipt.assign;
const d = en.receipt.detail;

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

/** Ana takes every A line, Ben every Z line except the eggs, which stay open. */
const anaA_benZ =
  (open: boolean) =>
  (g: { ana: string; ben: string }) =>
  ({ code, name }: { code: string | null; name: string }) =>
    open && name === 'MEDIUM EGGS 5 DZN' ? [] : code === 'A' ? [g.ana] : [g.ben];

const line = (name: string, nth = 0) =>
  screen.getAllByRole('button', { name: new RegExp(`^${name}, `) })[nth] as HTMLElement;

describe('assign screen with tax codes (Costco UK)', () => {
  it('shows what the taker pays, the tax part on the code chip, and the coupon', async () => {
    const g = await seedCostco(anaA_benZ(false));
    renderAt(`/expenses/${g.expenseId}/assign`);
    await screen.findByRole('button', { name: /^PURINA ONE 7.5KG, / });
    // 24.99 before VAT plus 4.99 VAT.
    expect(line('PURINA ONE 7.5KG')).toHaveAccessibleName(
      'PURINA ONE 7.5KG, £\u202f29.98, Ana, incl. £\u202f4.99 tax (A)',
    );
    // List 7.99, coupon 2.00, 5.99 after it, VAT 1.20.
    expect(line('OLD JAMAICA 24X330')).toHaveAccessibleName(
      'OLD JAMAICA 24X330, £\u202f7.19, Ana, £\u202f7.99, coupon -£\u202f2.00, incl. £\u202f1.20 tax (A)',
    );
    expect(line('DELVERDE FSILI KG')).toHaveAccessibleName(
      'DELVERDE FSILI KG, £\u202f4.79, Ben, no tax (Z)',
    );
    const row = line('PURINA ONE 7.5KG').closest('li') as HTMLElement;
    // The row stays on one line: the chip shows the code and rate, the tax part is its title.
    const chip = within(row).getByTitle('incl. £ 4.99 tax (A)');
    expect(chip).toHaveTextContent(/^A\s*20%$/);
    // A coupon is the only thing that adds a second, small line.
    expect(within(row).queryByText(/coupon/)).toBeNull();
    const coupon = line('OLD JAMAICA 24X330').closest('li') as HTMLElement;
    expect(within(coupon).getByText('£ 7.99, coupon -£ 2.00')).toBeVisible();
  });

  it('shows net, tax, and total for each member, and a member of Z lines pays no tax', async () => {
    const g = await seedCostco(anaA_benZ(false));
    renderAt(`/expenses/${g.expenseId}/assign`);
    await screen.findByRole('button', { name: /^PURINA ONE 7.5KG, / });
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    const ana = within(totals).getByText('Ana').closest('li') as HTMLElement;
    const ben = within(totals).getByText('Ben').closest('li') as HTMLElement;
    expect(ana).toHaveTextContent('Net £ 163.74, Tax £ 32.74');
    expect(within(ana).getByText('£ 196.48')).toBeVisible();
    expect(ben).toHaveTextContent('Net £ 258.27, Tax £ 0.00');
    expect(within(ben).getByText('£ 258.27')).toBeVisible();
    const total = within(totals).getByText(en.common.receiptTotal).closest('li') as HTMLElement;
    expect(total).toHaveTextContent('£ 454.75');
    expect(total).toHaveTextContent('Net £ 422.01, Tax £ 32.74');
    expect(screen.getByText(/^(\d+) of \1 items? assigned/)).toBeVisible();
    expect(screen.queryByText(/does not count in balances yet/)).toBeNull();
  });

  it('shows net and tax of the part that no one has yet', async () => {
    const g = await seedCostco(anaA_benZ(true));
    renderAt(`/expenses/${g.expenseId}/assign`);
    await screen.findByRole('button', { name: /^PURINA ONE 7.5KG, / });
    const totals = screen.getByRole('region', { name: s.totalsHeading });
    const open = within(totals).getByText(en.common.notAssignedYet).closest('li') as HTMLElement;
    expect(open).toHaveTextContent(s.unassignedAmount(1, '£ 9.99'));
    expect(open).toHaveTextContent('Net £ 9.99, Tax £ 0.00');
    // Members and the open part add up to the receipt, to the penny.
    expect(within(totals).getByText(en.common.receiptTotal).closest('li')).toHaveTextContent(
      '£ 454.75',
    );
  });

  it('the member totals add up to the expense total', async () => {
    const g = await seedCostco(anaA_benZ(false));
    const state = await loadState(g.groupId);
    const record = state.expenses[g.expenseId];
    if (record === undefined || record.data.split.method !== 'item') throw new Error('no receipt');
    const view = receiptAssignView(record.data.split.inputs, [g.ana, g.ben, g.chloe] as never[]);
    const sum = view.memberTaxes.reduce((n, m) => n + m.total, 0) + view.unassignedTax.total;
    expect(sum).toBe(record.data.amount);
    expect(view.memberTaxes.find((m) => m.member_id === g.ben)?.tax).toBe(0);
    const lines = receiptLines(state, record, record.data.split.inputs);
    expect(lines.filter((l) => l.taxCode === 'A')).toHaveLength(14);
    expect(lines.filter((l) => l.coupon > 0)).toHaveLength(11);
    // A line with no tax text for a code with no tax is told so; one with tax shows the amount.
    const z = lines.find((l) => l.taxCode === 'Z');
    const a = lines.find((l) => l.taxCode === 'A');
    expect(lineTaxText(z as never, 'GBP')).toMatch(/^no tax \(Z\)$/);
    expect(lineTaxText(a as never, 'GBP')).toMatch(/^incl\. £\u202f\d+\.\d\d tax \(A\)$/);
    expect(lineCouponText(z as never, 'GBP')).toBeNull();
  });

  it('a receipt with no tax codes shows the plain price as before', async () => {
    const { seedReceipt } = await import('./receipt-support');
    const g = await seedReceipt();
    renderAt(`/expenses/${g.expenseId}/assign`);
    expect(
      await screen.findByRole('button', { name: 'Pizza, £\u202f12.00, no one yet' }),
    ).toBeVisible();
    expect(screen.queryByText(/incl\./)).toBeNull();
  });
});

describe('expense detail with tax codes', () => {
  it('lists the tax code and the coupon of each item', async () => {
    const g = await seedCostco(anaA_benZ(false));
    renderAt(`/expenses/${g.expenseId}`);
    const list = await screen.findByRole('list', { name: d.itemsHeading });
    const rows = within(list).getAllByTestId('receipt-line-tax');
    // Every line has a code, so every line has the note.
    expect(rows).toHaveLength(45);
    expect(rows[0]).toHaveTextContent(d.taxCode('Z', '0'));
    const dates = within(list).getAllByText('PITD MEDJOOL DATE')[0]?.closest('li') as HTMLElement;
    expect(within(dates).getByTestId('receipt-line-tax')).toHaveTextContent(
      `${d.taxCode('Z', '0')}, ${d.coupon('-£ 4.50')}`,
    );
    const purina = within(list).getByText('PURINA ONE 7.5KG').closest('li') as HTMLElement;
    expect(within(purina).getByTestId('receipt-line-tax')).toHaveTextContent('Tax code A, 20%');
  });
});

describe('the receipt in the activity log', () => {
  async function versions() {
    const g = await seedCostco(anaA_benZ(false));
    const state = await loadState(g.groupId);
    const before = state.expenses[g.expenseId];
    if (before === undefined || before.data.split.method !== 'item') throw new Error('no receipt');
    const inputs: ItemInputs = before.data.split.inputs;
    const ctx = { state, today: '2025-11-02' };
    const change = (edit: (inputs: ItemInputs) => ItemInputs) => {
      const data = { ...before.data, split: { ...before.data.split, inputs: edit(inputs) } };
      return diffLines('expense', before, { ...before, version: 2, data } as never, ctx);
    };
    return { change, inputs, before, ctx };
  }

  it('reads a changed tax code and a changed coupon in words', async () => {
    const { change } = await versions();
    let done = false;
    const satin = (i: ItemInputs) =>
      i.items.map((l) => {
        if (done || l.tax_code !== 'A') return l;
        done = true;
        return { ...l, tax_code: 'Z' };
      });
    expect(change((i) => ({ ...i, items: satin(i) }))).toEqual([
      'Tax code of KS TRIP SATIN 10X4 A → Z',
    ]);
    const coupon = change((i) => ({
      ...i,
      items: i.items.map((l) => (l.coupon === 450 ? { ...l, coupon: 500 } : l)),
    }));
    expect(coupon).toEqual([
      'Coupon of PITD MEDJOOL DATE £\u202f4.50 → £\u202f5.00',
      'Coupon of PITD MEDJOOL DATE £\u202f4.50 → £\u202f5.00',
    ]);
  });

  it('reads a tax group that was added, changed, or removed, and the switch for tax in prices', async () => {
    const { change } = await versions();
    expect(
      change((i) => ({
        ...i,
        tax_groups: (i.tax_groups ?? []).map((g) =>
          g.code === 'A' ? { ...g, amount: 3000, rate: '18' } : g,
        ),
      })),
    ).toEqual(['Tax code A rate 20% → 18%', 'Tax code A amount £\u202f32.74 → £\u202f30.00']);
    expect(
      change((i) => ({ ...i, tax_groups: (i.tax_groups ?? []).filter((g) => g.code !== 'Z') })),
    ).toEqual(['Tax code Z removed']);
    expect(
      change((i) => ({
        ...i,
        tax_groups: [...(i.tax_groups ?? []), { code: 'B', rate: '5', amount: 0 }],
      })),
    ).toEqual(['Tax code B added £\u202f0.00 at 5%']);
    expect(change((i) => ({ ...i, tax_included: true }))).toEqual([
      'Tax added on top → in the prices',
    ]);
  });

  it('keeps the generic line for a change that is not about tax', async () => {
    const { change } = await versions();
    expect(change((i) => ({ ...i }))).toEqual([]);
    expect(
      change((i) => ({
        ...i,
        items: i.items.map((l, n) => (n === 0 ? { ...l, quantity: 2 } : l)),
      })),
    ).toEqual([en.activity.diff.splitInputs]);
  });
});

describe('the item split editor keeps tax data on edit and save', () => {
  it('carries tax codes, coupons, and tax groups through the draft unchanged', async () => {
    const g = await seedCostco(anaA_benZ(false));
    const state = await loadState(g.groupId);
    const record = state.expenses[g.expenseId];
    if (record === undefined || record.data.split.method !== 'item') throw new Error('no receipt');
    const saved = record.data.split.inputs;
    const labels = Object.fromEntries(record.data.items.map((i) => [i.id, i.label]));

    const split = draftFromSplit(record.data.split, 'GBP', labels);
    expect(split.items.taxGroups).toEqual(saved.tax_groups);
    expect(split.items.lines.filter((l) => l.taxCode !== undefined)).toHaveLength(45);
    expect(split.items.lines.filter((l) => l.coupon !== undefined)).toHaveLength(11);

    const evaluation = evaluateSplit(split, {
      total: record.data.amount,
      refund: false,
      currency: 'GBP',
      groupMemberIds: [g.ana, g.ben, g.chloe, g.dan],
    });
    expect(evaluation.error).toBeNull();
    expect(evaluation.valid).toBe(true);
    if (evaluation.split?.method !== 'item') throw new Error('no item split');
    expect(evaluation.split.inputs.tax_groups).toEqual(saved.tax_groups);
    expect(evaluation.split.inputs.items.map((i) => [i.tax_code, i.coupon, i.price])).toEqual(
      saved.items.map((i) => [i.tax_code, i.coupon, i.price]),
    );
  });

  it('an edit that changes the title only saves the same codes, coupons, and groups', async () => {
    const g = await seedCostco(anaA_benZ(false));
    const state = await loadState(g.groupId);
    const record = state.expenses[g.expenseId];
    if (record === undefined) throw new Error('no expense');
    const draft: ExpenseDraft = {
      ...draftFromExpense(record.data, 'GBP'),
      title: 'Costco, Saturday',
    };
    const payload = buildExpensePayload(
      draft,
      { currency: 'GBP', groupMemberIds: [g.ana, g.ben, g.chloe, g.dan] },
      record.data,
    );
    await updateExpense(
      { groupId: g.groupId, memberId: g.ana },
      g.expenseId,
      record.version,
      payload,
    );
    const after = (await loadState(g.groupId)).expenses[g.expenseId];
    expect(after?.data.title).toBe('Costco, Saturday');
    if (after?.data.split.method !== 'item' || record.data.split.method !== 'item') {
      throw new Error('not an item split');
    }
    expect(after.data.split.inputs.tax_groups).toEqual(record.data.split.inputs.tax_groups);
    expect(after.data.split.inputs.items).toEqual(record.data.split.inputs.items);
    expect(after.data.split.inputs.tax).toBe(3274);
    expect(after.data.shares).toEqual(record.data.shares);
    // The detail still lists the codes after the edit.
    renderAt(`/expenses/${g.expenseId}`);
    const list = await screen.findByRole('list', { name: d.itemsHeading });
    expect(within(list).getAllByTestId('receipt-line-tax')).toHaveLength(45);
  });
});
