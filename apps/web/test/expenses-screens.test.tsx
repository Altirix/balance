import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { isPickableDay } from '../src/components/form/days';
import { longDay } from '../src/components/form/MonthCalendar';
import { pickFormDate } from './date-sheet-support';
import userEvent from '@testing-library/user-event';
import {
  DEFAULT_CATEGORIES,
  MAX_ITEM_LABEL_LENGTH,
  MAX_TITLE_LENGTH,
  SEED_CATEGORIES,
  categoryById,
} from '@balance/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addExpense } from '../src/features/expenses/data';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { en } from '../src/i18n/en';
import { categoryRow, chosenCategory, openCategorySheet } from './category-row-support';
import { addExtra, chooseFor, openEmptyItemEditor, typeItem } from './item-editor-support';
import { getSyncStatus, setOnline } from '../src/state/sync-status';
import { addEveryoneToSplit, resetAll, expectHeading } from './helpers';
import { outboxEvents } from './expenses-support';
import { findHeroAmount } from './hero-support';
import { renderAt } from './render-at';
import { type WithDan, world } from './world';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await resetAll();
});

const e = en.expenses;

/** Save an expense the way the form does, for tests that start from the list or the detail. */
async function seedExpense(g: WithDan, title = 'Groceries') {
  const ids = [g.ana, g.ben, g.chloe];
  const draft = {
    ...newExpenseDraft({ date: '2025-11-01', payerId: g.ben, participantIds: ids }),
    title,
    amount: '48.00',
  };
  const payload = buildExpensePayload(draft, {
    currency: 'GBP',
    groupMemberIds: [...ids, g.dan],
  });
  return addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
}

/** Text of a list row without the round letter of the member. */
const rowText = (li: HTMLElement) => li.textContent ?? '';

async function amountField() {
  return screen.findByLabelText(en.common.amount);
}

describe('add expense form', () => {
  it('says the expense was not saved when the phone is offline and its storage is full', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await amountField(), '12.50');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Lunch');
    await addEveryoneToSplit();
    setOnline(false);
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'outbox') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    });

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(e.form.saveFailedStorageFull);
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Lunch');
  });

  it('shows field errors beside the fields, keeps typed data, and saves nothing', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    const amount = await amountField();
    await addEveryoneToSplit();
    await userEvent.type(screen.getByLabelText(en.common.description), 'Dinner');
    // No amount yet: Save waits, and the line above it says why (board AddExpenseNoAmount).
    const save = screen.getByRole('button', { name: e.form.save });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(en.sheets.expense.waysNoAmount(4));
    await userEvent.type(amount, '0');
    await userEvent.click(save);

    expect(amount).toHaveAttribute('aria-invalid', 'true');
    const message = screen.getByText(e.form.errors.amount);
    expect(amount.getAttribute('aria-describedby')).toContain(message.id);
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Dinner');
    expect(screen.getByRole('alert')).toHaveTextContent(e.form.fixErrors);
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('names the description field when it is empty', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await amountField(), '12.50');
    await addEveryoneToSplit();
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    const field = screen.getByLabelText(en.common.description);
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field.getAttribute('aria-describedby')).toContain('expense-title-error');
    // It asks in place: the placeholder is the ask, and the error stays for screen readers only.
    expect(field).toHaveAttribute('placeholder', en.common.ask.description);
    expect(screen.getByText(e.form.errors.title)).toHaveClass('sr-only');

    // A typed value that is wrong is listed in one line under the card, which the input points to.
    fireEvent.change(field, { target: { value: 'x'.repeat(MAX_TITLE_LENGTH + 1) } });
    const problem = await screen.findByText(e.form.errors.titleLong(MAX_TITLE_LENGTH));
    expect(field.getAttribute('aria-describedby')).toContain(problem.id);
  });

  it('money input rejects bad input: letters, a minus sign, too many decimals', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    const amount = await amountField();
    expect(amount).toHaveAttribute('inputmode', 'decimal');

    await userEvent.type(amount, 'abc');
    expect(amount).toHaveValue('');

    await userEvent.type(amount, '12,5x');
    expect(amount).toHaveValue('12.5');

    await userEvent.clear(amount);
    await userEvent.type(amount, '1.234');
    expect(screen.getByText(e.form.errors.amountPrecision(2, 'GBP'))).toBeVisible();

    await userEvent.clear(amount);
    await userEvent.type(amount, '-5');
    expect(screen.getByText(e.form.errors.amountNegative)).toBeVisible();

    // A pasted "£-5" keeps its minus: the field says to use Refund instead of saving £ 5.
    await userEvent.clear(amount);
    await userEvent.click(amount);
    await userEvent.paste('£-5');
    expect(amount).toHaveValue('-5');
    expect(screen.getByText(e.form.errors.amountNegative)).toBeVisible();
  });

  it('starts in the group currency with a currency picker and no rate section', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    const currency = await screen.findByRole('button', {
      name: en.currency.picker.openLabel('GBP British pound'),
    });
    expect(currency).toBeEnabled();
    expect(screen.queryByText(en.common.exchangeRate)).not.toBeInTheDocument();
  });

  it('keeps the form dense: hints on focus, a placeholder, options closed, scan as a description', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    const amount = await amountField();
    const description = screen.getByLabelText(en.common.description);
    // The example is a placeholder, not the label.
    expect(description).toHaveAttribute('placeholder', e.form.descriptionHint);
    expect(screen.queryByText(e.form.descriptionHint)).toBeNull();
    // The hero amount has no hint: the big empty "0.00" already says what goes there.
    expect(amount).not.toHaveAttribute('aria-describedby');
    // Scan receipt is a link whose description is the hint.
    expect(screen.getByRole('link', { name: en.common.scanReceipt })).toHaveAccessibleDescription(
      en.expenses.scanEntry.hint,
    );
    // No "More options" row and no Refund switch: a refund starts from a saved expense (D39).
    expect(screen.queryByRole('button', { name: /More options/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /Refund/ })).toBeNull();
    expect(screen.queryByText(en.refunds.formNote)).toBeNull();
  });

  it('shows an amount error without focus', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await amountField(), '1.234');
    await userEvent.tab();
    expect(await screen.findByText(e.form.errors.amountPrecision(2, 'GBP'))).toBeVisible();
  });

  it('saves an equal split among members active today and opens the list', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const router = renderAt('/group/add');
    await userEvent.type(await amountField(), '48');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Groceries');
    await addEveryoneToSplit();

    const card = screen.getByRole('list', { name: en.sheets.split.rows });
    expect(within(card).getAllByRole('listitem').map(rowText)).toEqual([
      'Ana£12.00',
      'Ben£12.00',
      'Chloe£12.00',
      'Dan£12.00',
    ]);

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const [event] = await outboxEvents();
    expect(event?.type).toBe('expense.created');
    if (event?.type !== 'expense.created') return;
    expect(event.payload.amount).toBe(4800);
    expect(event.payload.payers[0]?.member_id).toBe(g.ana);
    expect(getSyncStatus()).toEqual({ kind: 'pending', count: 1 });
    expect(await screen.findByText('Groceries')).toBeVisible();
  });

  it('a stored refund entered on its own still edits as a refund and saves a negative amount', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const ids = [g.ana, g.ben, g.chloe, g.dan];
    const draft = {
      ...newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids }),
      title: 'Returned shoes',
      amount: '10',
      refund: true,
    };
    const payload = buildExpensePayload(draft, { currency: 'GBP', groupMemberIds: ids });
    const created = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    renderAt(`/expenses/${created.entity_id}/edit`);
    // The refund state shows as one plain line; there is nothing to switch.
    expect(await screen.findByText(en.refunds.formNote)).toBeVisible();
    expect(screen.queryByRole('switch', { name: /Refund/ })).toBeNull();
    expect(await amountField()).toHaveValue('10.00');
    await userEvent.clear(await amountField());
    await userEvent.type(await amountField(), '12');
    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const [, event] = await outboxEvents();
    if (event?.type !== 'expense.updated') throw new Error('wrong type');
    expect(event.payload.amount).toBe(-1200);
    expect(event.payload.shares.map((s) => s.amount)).toEqual([-300, -300, -300, -300]);
  });

  it('counts days from 2000-01-01 to today as pickable, and no others', () => {
    expect(isPickableDay('1999-12-31', '2026-06-10')).toBe(false);
    expect(isPickableDay('2000-01-01', '2026-06-10')).toBe(true);
    expect(isPickableDay('2026-06-10', '2026-06-10')).toBe(true);
    expect(isPickableDay('2026-06-11', '2026-06-10')).toBe(false);
  });

  it('the Date sheet offers today as the day to use', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-10T12:00:00Z'));
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');

    fireEvent.click(await screen.findByLabelText(en.common.date));

    const sheet = await screen.findByRole('dialog', { name: en.common.date });
    expect(within(sheet).getByRole('button', { name: longDay('2026-06-10') })).toBeEnabled();
    expect(within(sheet).getByRole('button', { name: /^Use / })).toHaveTextContent(
      `Use ${longDay('2026-06-10')}`,
    );
  });

  it('starts with nobody in the split; Everyone adds those in the group on the date', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await amountField(), '30');
    expect(screen.queryByRole('list', { name: en.sheets.split.rows })).toBeNull();
    const save = screen.getByRole('button', { name: e.form.save });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(en.sheets.expense.noPeople);

    // Dan joins on 15 Oct 2025.
    await pickFormDate('2025-10-01');
    expect(screen.queryByRole('list', { name: en.sheets.split.rows })).toBeNull();
    await addEveryoneToSplit();
    const card = screen.getByRole('list', { name: en.sheets.split.rows });
    expect(within(card).getAllByRole('listitem').map(rowText)).toEqual([
      'Ana£10.00',
      'Ben£10.00',
      'Chloe£10.00',
    ]);
    expect(save).toBeEnabled();
  });
});

describe('split card', () => {
  const c = en.sheets.split;
  const footer = () => screen.getByText((_, el) => el?.id === 'save-summary');
  async function openEditor(amount = '48') {
    renderAt('/group/add');
    await userEvent.type(await amountField(), amount);
    await userEvent.type(screen.getByLabelText(en.common.description), 'Groceries');
    await addEveryoneToSplit();
    return screen.getByRole('list', { name: c.rows });
  }

  it('Shares tab: steppers, each percent, the total, saved as a weight split (D50)', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    await openEditor();
    await userEvent.click(screen.getByRole('tab', { name: e.methods.weight }));
    const fields = ['Ana', 'Ben', 'Chloe', 'Dan'].map((n) =>
      screen.getByLabelText(e.split.weightLabel(n)),
    );
    expect(fields.map((f) => (f as HTMLInputElement).value)).toEqual(['1', '1', '1', '1']);
    // − stops at 1; + adds one share.
    expect(screen.getByRole('button', { name: c.less('Ana') })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: c.more('Ana') }));
    expect(fields[0]).toHaveValue('2');
    for (const [i, value] of ['4', '3', '2', '1'].entries()) {
      const field = fields[i] as HTMLElement;
      await userEvent.clear(field);
      await userEvent.type(field, value);
    }
    const rows = screen.getByRole('list', { name: c.rows });
    expect(within(rows).getAllByRole('listitem')[3]).toHaveTextContent('10%£ 4.80');
    expect(screen.getByText(c.sharesTotal('10'))).toBeVisible();
    expect(screen.getByText(c.percentTip)).toBeVisible();
    expect(footer()).toHaveTextContent(en.sheets.expense.byShares('£ 48.00', '10', '£ 4.80'));

    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.split.method).toBe('weight');
    expect(Object.fromEntries(event.payload.shares.map((s) => [s.member_id, s.amount]))).toEqual({
      [g.ana]: 1920,
      [g.ben]: 1440,
      [g.chloe]: 960,
      [g.dan]: 480,
    });
  });

  it('Exact tab says what is left or over, and Save waits until it adds up', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await openEditor('48');
    await userEvent.click(screen.getByRole('tab', { name: e.methods.exact }));
    const ana = screen.getByLabelText(e.split.exactLabel('Ana'));
    expect(ana).toHaveValue('12.00');
    await userEvent.clear(ana);
    await userEvent.type(ana, '30');
    expect(screen.getByText(c.exactOf('£ 66.00', '£ 48.00'))).toBeVisible();
    expect(screen.getByText(c.over('£ 18.00'))).toBeVisible();
    expect(footer()).toHaveTextContent(en.sheets.expense.exactOver('£ 18.00'));
    expect(screen.getByRole('button', { name: e.form.save })).toBeDisabled();
    await userEvent.type(ana, 'x');
    expect(ana).toHaveValue('30');
    await userEvent.clear(ana);
    await userEvent.type(ana, '6');
    expect(screen.getByText(c.left('£ 6.00'))).toBeVisible();
    expect(footer()).toHaveTextContent(en.sheets.expense.exactLeft('£ 6.00'));
    await userEvent.type(ana, '.00');
    await userEvent.clear(ana);
    await userEvent.type(ana, '12');
    expect(screen.queryByText(c.left('£ 0.00'))).toBeNull();
    expect(screen.getByRole('button', { name: e.form.save })).toBeEnabled();
  });

  it('× takes a person out; the last one stays; Equal rows are read-only', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    const rows = await openEditor('30');
    expect(
      screen.getByRole('heading', { name: `${en.common.split} · ${c.people(4)}` }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: c.remove('Dan') }));
    expect(screen.getByLabelText(c.pays('Ana', '£ 10.00'))).toBeInTheDocument();
    expect(within(rows).queryByRole('textbox')).toBeNull();
    expect(footer()).toHaveTextContent(en.sheets.expense.even('£ 30.00', 3, '£ 10.00'));
    await userEvent.click(screen.getByRole('button', { name: c.remove('Ana') }));
    await userEvent.click(screen.getByRole('button', { name: c.remove('Ben') }));
    expect(within(rows).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: c.remove('Chloe') })).toBeNull();
  });

  it('adds people back with the Add a member chips', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    const rows = await openEditor('40');
    expect(screen.queryByRole('group', { name: en.common.addAMember })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: c.remove('Dan') }));
    await userEvent.click(screen.getByRole('button', { name: c.remove('Chloe') }));
    const chips = within(screen.getByRole('group', { name: en.common.addAMember }));
    expect(chips.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      c.everyoneLabel,
      c.addOneLabel('Chloe'),
      c.addOneLabel('Dan'),
    ]);
    await userEvent.click(chips.getByRole('button', { name: c.addOneLabel('Dan') }));
    expect(within(rows).getAllByRole('listitem').map(rowText)).toEqual([
      'Ana£13.34',
      'Ben£13.33',
      'Dan£13.33',
    ]);
    // One left to add: no "Everyone".
    expect(screen.queryByRole('button', { name: c.everyoneLabel })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: c.addOneLabel('Chloe') }));
    expect(within(rows).getAllByRole('listitem')).toHaveLength(4);
    expect(screen.queryByRole('group', { name: en.common.addAMember })).toBeNull();
  });

  it('marks a person in the split who is not in the group on the date', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await openEditor('40');
    await userEvent.click(screen.getByRole('button', { name: c.remove('Ana') }));
    await pickFormDate('2025-10-01');
    expect(screen.getByText(c.notInGroup)).toBeVisible();
    expect(screen.getByText(c.notInNotice('Dan'))).toBeVisible();
  });

  it('says "or" when equal shares differ by the rounding', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await openEditor('10');
    await userEvent.click(screen.getByRole('button', { name: c.remove('Dan') }));
    expect(footer()).toHaveTextContent(
      en.sheets.expense.nearlyEven('£ 10.00', 3, '£ 3.34', '£ 3.33'),
    );
  });

  it('tabs work with the arrow keys', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await openEditor();
    const equal = screen.getByRole('tab', { name: e.methods.equal });
    equal.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: e.methods.weight })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('tab', { name: e.methods.weight })).toHaveFocus();
    await userEvent.keyboard('{End}');
    // Equal, Shares, Exact and Items (G108, board AddExpenseItemsNew).
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      e.methods.equal,
      e.methods.weight,
      e.methods.exact,
      en.sheets.items.tab,
    ]);
    expect(screen.getByRole('tab', { name: en.sheets.items.tab })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await userEvent.keyboard('{ArrowRight}');
    expect(equal).toHaveAttribute('aria-selected', 'true');
  });

  it('Items tab: the wireframe receipt gives Ana 14.58, Ben 16.50, Chloe 5.22 and saves', async () => {
    const user = userEvent.setup();
    const g = await openEmptyItemEditor(user);
    const lines: [string, string][] = [
      ['Margherita', '11.00'],
      ['Pepperoni', '12.50'],
      ['Garlic bread', '4.50'],
      ['Cola', '5.00'],
    ];
    for (const [name, price] of lines) await typeItem(name, price, user);
    await addExtra('tip', '3.30', user);
    expect(screen.getByRole('heading', { name: en.sheets.items.title })).toBeVisible();
    expect(screen.getByText(en.sheets.items.count(4))).toBeVisible();

    const assign = async (member: string, ...items: string[]) => {
      await chooseFor(member, user);
      for (const item of items) {
        await user.click(screen.getByRole('button', { name: new RegExp(`^${item}, `) }));
      }
    };
    await assign('Ana', 'Margherita', 'Garlic bread');
    await assign('Ben', 'Pepperoni');
    // Cola has nobody yet: it says so.
    expect(screen.getByRole('button', { name: /^Cola, / })).toHaveAccessibleName(
      `Cola, £\u202f5.00, ${en.sheets.items.nobody}`,
    );
    await assign('Ben', 'Cola');
    await assign('Chloe', 'Garlic bread', 'Cola');
    await user.click(screen.getByRole('button', { name: en.sheets.items.done }));

    // The split card: who had what, and every item has someone.
    const rows = within(await screen.findByRole('list', { name: en.sheets.items.rows }))
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(rows).toEqual([
      'Ana2 items + share of tax and tip£\u202f14.58',
      'Ben2 items + share of tax and tip£\u202f16.50',
      'Chloe2 items + share of tax and tip£\u202f5.22',
    ]);
    expect(screen.getByRole('button', { name: en.sheets.items.open })).toHaveAccessibleDescription(
      '4 items',
    );
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('36.30');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('wrong type');
    expect(event.payload.amount).toBe(3630);
    expect(event.payload.split.method).toBe('item');
    expect(Object.fromEntries(event.payload.shares.map((s) => [s.member_id, s.amount]))).toEqual({
      [g.ana]: 1458,
      [g.ben]: 1650,
      [g.chloe]: 522,
    });
  });
});

describe('expenses list', () => {
  it('shows the empty state with an add action', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/expenses');
    expect(await screen.findByText(e.list.empty)).toBeVisible();
    expect(screen.getByRole('link', { name: e.list.emptyAction })).toHaveAttribute(
      'href',
      '/group/add',
    );
  });

  it('reflects a saved expense without a reload, newest first, with your share', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/expenses');
    expect(await screen.findByText(e.list.empty)).toBeVisible();

    await seedExpense(g, 'Groceries');
    const row = await screen.findByRole('link', { name: /^Groceries, £\u202f48.00/ });
    expect(row).toHaveAttribute('href', expect.stringMatching(/^\/expenses\//));
    expect(row).toHaveTextContent(`${e.list.severalPaid(['Ben'])} · ${e.list.rowShare('£ 16.00')}`);
    // A waiting row has a mark and a name; the count is the sync pill's alone.
    expect(row).toHaveAccessibleName(new RegExp(e.common.pendingBadge));
    expect(screen.getByRole('link', { name: new RegExp(en.common.addExpense) })).toBeVisible();
  });
});

const pk = en.categories.picker;

describe('category picker', () => {
  /** The Category row, once it shows `name`. */
  const chosen = chosenCategory;
  /** The Category row: opens the sheet with every category. */
  const more = categoryRow;
  const sheet = () => screen.queryByRole('dialog', { name: en.common.category });
  const list = () => screen.getByRole('listbox', { name: pk.chooser(en.common.category) });

  it('is one field, starts on Other, and lists every category in a sheet when opened', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await amountField();
    // Details card B3: one Category row showing the chosen one with its coloured tile, and ›.
    const details = within(screen.getByRole('region', { name: e.form.details }));
    expect(details.getByRole('button', { name: pk.trigger(en.common.category, 'Other') })).toBe(
      chosen('Other'),
    );
    expect(screen.queryByRole('radiogroup', { name: en.common.category })).toBeNull();
    expect(chosen('Other').querySelector('.cat-tile')).not.toBeNull();
    expect(more()).toHaveAttribute('aria-haspopup', 'dialog');
    expect(more()).toHaveAttribute('aria-expanded', 'false');
    expect(sheet()).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();

    await openCategorySheet(more());
    // The sheet loads on first use.
    expect(await screen.findByRole('dialog', { name: en.common.category })).toHaveAttribute(
      'aria-modal',
      'true',
    );
    expect(more()).toHaveAttribute('aria-expanded', 'true');
    // Every default category and default sub-category, in one list.
    expect(within(list()).getAllByRole('option')).toHaveLength(SEED_CATEGORIES.length);
    const other = within(list()).getByRole('option', { name: 'Other' });
    expect(other).toHaveAttribute('aria-selected', 'true');
    expect(other).toHaveTextContent('✓');
    expect(within(list()).getByRole('option', { name: 'Food' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    expect(within(list()).getByRole('option', { name: 'Food' })).not.toHaveTextContent('✓');
    // Line art only (gap 96): each option draws its icon, no emoji.
    expect(list().querySelectorAll('svg.cat-glyph, svg.cat-tile__icon')).toHaveLength(
      within(list()).getAllByRole('option').length,
    );
    // Focus moves into the sheet, onto the list; the page behind does not scroll.
    expect(list()).toHaveFocus();
    expect(list()).toHaveAttribute('aria-activedescendant', other.id);
    expect(document.documentElement).toHaveClass('modal-open');
    expect(screen.getByRole('searchbox', { name: en.common.searchCategories })).toHaveAttribute(
      'placeholder',
      pk.searchOrCreate,
    );
    // Board CategoryPicker: the row's chips as Suggested, then a card per top-level category,
    // then New category.
    const suggested = within(screen.getByRole('group', { name: en.common.suggested }));
    expect(suggested.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Other',
      'Food',
      'Eating out',
    ]);
    expect(suggested.getByRole('button', { name: 'Other' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: en.common.newCategory })).toBeVisible();
    expect(screen.getByText(pk.manage)).toBeVisible();
    await userEvent.click(suggested.getByRole('button', { name: 'Food' }));
    expect(sheet()).toBeNull();
    expect(chosen('Food')).toBeVisible();
  });

  it('creates a category from the search on the New category page, and the form keeps what was typed', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await userEvent.type(await amountField(), '12');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Kayak');
    await addEveryoneToSplit();
    await openCategorySheet(more());
    await userEvent.type(
      screen.getByRole('searchbox', { name: en.common.searchCategories }),
      'Boats',
    );
    await userEvent.click(screen.getByRole('button', { name: pk.create('Boats') }));
    expect(sheet()).toBeNull();
    await expectHeading({ level: 1, name: en.common.newCategory });
    // The search text names a new top-level category on the Category card (sheet 17).
    expect(screen.getByRole('button', { name: /^Boats/ })).toHaveTextContent(
      en.categories.editor.newMeta,
    );

    // Back returns to the form as it was.
    await userEvent.click(screen.getByRole('button', { name: en.common.back }));
    expect(await amountField()).toHaveValue('12');
    expect(chosen('Other')).toBeVisible();

    await openCategorySheet(more());
    await userEvent.type(
      screen.getByRole('searchbox', { name: en.common.searchCategories }),
      'Boats{Enter}',
    );
    await screen.findByRole('heading', { level: 1, name: en.common.newCategory });
    await userEvent.click(screen.getByRole('button', { name: en.categories.editor.create }));
    expect(
      await screen.findByRole('button', { name: pk.trigger(en.common.category, 'Boats') }),
    ).toBeVisible();
    expect(screen.getByLabelText(en.common.description)).toHaveValue('Kayak');
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const [created, expense] = await outboxEvents();
    if (created?.type !== 'category.created') throw new Error('expected a created category');
    if (expense?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(expense.payload.category_id).toBe(created.entity_id);
  });

  it('stores the entity ID of the picked category, closes at once, and returns focus', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await amountField();
    await openCategorySheet(more());
    await userEvent.click(within(list()).getByRole('option', { name: 'Eating out' }));
    expect(sheet()).toBeNull();
    expect(document.documentElement).not.toHaveClass('modal-open');
    expect(chosen('Eating out')).toBeVisible();
    expect(more()).toHaveFocus();
    await userEvent.type(await amountField(), '20');
    await userEvent.type(screen.getByLabelText(en.common.description), 'Lunch');
    await addEveryoneToSplit();
    await userEvent.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    if (event?.type !== 'expense.created') throw new Error('expected a created expense');
    expect(event.payload.category_id).toBe(categoryById('eating-out').entityId);
  });

  it('filters by search, moves with arrow keys, and Escape or Close dismiss without a change', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/group/add');
    await amountField();
    const user = userEvent.setup();
    await openCategorySheet(more(), user);
    await user.type(screen.getByRole('searchbox', { name: en.common.searchCategories }), 'eat');
    expect(
      within(list())
        .getAllByRole('option')
        .map((r) => r.textContent),
    ).toEqual([expect.stringContaining('Eating out')]);
    // Enter in the search picks the first match and never submits the form.
    await user.keyboard('{Enter}');
    expect(sheet()).toBeNull();
    expect(chosen('Eating out')).toBeVisible();
    expect(more()).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);

    await openCategorySheet(more(), user);
    await user.type(screen.getByRole('searchbox', { name: en.common.searchCategories }), 'zzz');
    expect(screen.getByText(pk.noneCalled('zzz'))).toBeVisible();
    expect(screen.getByRole('button', { name: pk.create('zzz') })).toBeVisible();
    expect(within(list()).queryAllByRole('option')).toHaveLength(0);
    await user.clear(screen.getByRole('searchbox', { name: en.common.searchCategories }));

    // Arrow keys move the active option from the search into the list; Escape closes.
    await user.keyboard('{ArrowDown}');
    expect(list()).toHaveFocus();
    const options = () => within(list()).getAllByRole('option');
    await user.keyboard('{Home}');
    expect(list()).toHaveAttribute('aria-activedescendant', options()[0]?.id);
    await user.keyboard('{ArrowDown}');
    expect(list()).toHaveAttribute('aria-activedescendant', options()[1]?.id);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(list()).toHaveAttribute('aria-activedescendant', options()[0]?.id);
    await user.keyboard('{End}');
    expect(list()).toHaveAttribute('aria-activedescendant', options().at(-1)?.id);
    await user.keyboard('{Escape}');
    expect(sheet()).toBeNull();
    expect(chosen('Eating out')).toBeVisible();
    expect(more()).toHaveFocus();

    // Tab stays in the sheet.
    await openCategorySheet(more(), user);
    await user.tab();
    await user.tab();
    await user.tab();
    expect(sheet()).toContainElement(document.activeElement as HTMLElement);

    await user.click(screen.getByRole('button', { name: en.common.close }));
    expect(sheet()).toBeNull();
    expect(chosen('Eating out')).toBeVisible();
    expect(more()).toHaveFocus();

    // The list opens on the chosen one; Home then Enter picks the first.
    await openCategorySheet(more(), user);
    await user.keyboard('{Home}{Enter}');
    expect(sheet()).toBeNull();
    expect(chosen(DEFAULT_CATEGORIES[0]!.label)).toBeVisible();
    expect(more()).toHaveFocus();
  });

  it('shows the icon and name in the list and on the detail screen', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedExpense(g, 'Groceries');
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /^Groceries, £\u202f48.00/ });
    // The list shows the category as its tile (gap 53); the name is on the detail screen.
    expect(row.querySelector('.cat-tile[data-tone]')).not.toBeNull();
    await userEvent.click(row);
    await expectHeading({ level: 1, name: 'Groceries' });
    // The detail leads the category with the same tile, and Paid by with the payer's avatar.
    const value = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling;
    expect(value(en.common.category)).toHaveTextContent(/^\s*Other$/);
    expect(value(en.common.category)?.querySelector('.cat-tile[data-tone]')).not.toBeNull();
    expect(value(en.common.paidBy)?.querySelector('.member-avatar')).not.toBeNull();
  });
});

describe('item names', () => {
  async function openItems() {
    await openEmptyItemEditor();
    await userEvent.click(screen.getByRole('button', { name: en.sheets.items.add }));
    return screen.getByLabelText(en.sheets.item.name);
  }

  it('drops a hidden character as it is typed, so the name needs no fixing', async () => {
    const name = await openItems();
    fireEvent.change(name, { target: { value: 'Co\u202ela\u200B 🥤' } });
    expect(name).toHaveValue('Cola 🥤');
    expect(name).not.toHaveAttribute('aria-invalid');
  });

  it('says when a name is too long', async () => {
    const name = await openItems();
    fireEvent.change(name, { target: { value: 'x'.repeat(MAX_ITEM_LABEL_LENGTH + 1) } });
    const message = document.getElementById(name.getAttribute('aria-describedby') ?? '');
    expect(message).toHaveTextContent(e.items.errorNameLong(MAX_ITEM_LABEL_LENGTH));
  });
});

describe('expense detail', () => {
  it('shows fields and shares, edits with base_version, and deletes after confirmation', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedExpense(g, 'Groceries');
    const router = renderAt(`/expenses/${created.entity_id}`);

    await expectHeading({ level: 1, name: 'Groceries' });
    expect(await findHeroAmount('£ 48.00')).toBeVisible();
    expect(screen.getAllByText('Ben').length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('link', { name: en.common.editExpense }));
    const title = await screen.findByLabelText(en.common.description);
    expect(title).toHaveValue('Groceries');
    await userEvent.clear(title);
    await userEvent.type(title, 'Weekly shop');
    await userEvent.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    const updated = events[1];
    expect(updated?.type).toBe('expense.updated');
    expect(updated?.entity_id).toBe(created.entity_id);
    expect(updated?.base_version).toBe(1);
    if (updated?.type !== 'expense.updated') return;
    expect(updated.payload.title).toBe('Weekly shop');
    expect(updated.payload.payers[0]?.member_id).toBe(g.ben);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/expenses/${created.entity_id}`),
    );
    // The detail, not the form: its actions hold Delete.
    const actions = await screen.findByRole('group', { name: e.detail.actions });
    await userEvent.click(within(actions).getByRole('button', { name: e.detail.delete }));
    // The same sheet as the trash on Edit expense (board EditExpenseDelete, item 10).
    const dialog = await screen.findByRole('alertdialog', { name: e.detail.confirmTitle });
    expect(within(dialog).getByRole('button', { name: e.detail.sheetClose })).toBeVisible();
    expect(await outboxEvents()).toHaveLength(2);
    await userEvent.click(within(dialog).getByRole('button', { name: e.detail.confirmYes }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(3));
    const deleted = (await outboxEvents())[2];
    expect(deleted?.type).toBe('expense.deleted');
    expect(deleted?.base_version).toBe(2);
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    expect(await screen.findByText(e.list.empty)).toBeVisible();
  });

  it('keep expense closes the confirmation without writing an event', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedExpense(g);
    renderAt(`/expenses/${created.entity_id}`);
    await userEvent.click(await screen.findByRole('button', { name: e.detail.delete }));
    await userEvent.click(await screen.findByRole('button', { name: e.detail.sheetClose }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(1);
  });

  it('shows your share under the amount', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const created = await seedExpense(g);
    renderAt(`/expenses/${created.entity_id}`);
    const label = await screen.findByText(e.detail.yourShare, { exact: false });
    expect(label).toHaveTextContent(`${e.detail.yourShare} £ 16.00`);
  });

  it('leaves your share out when you are not in the split', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save({ me: 'Dan' });
    const created = await seedExpense(g);
    renderAt(`/expenses/${created.entity_id}`);
    expect(await findHeroAmount('£ 48.00')).toBeVisible();
    expect(screen.queryByText(e.detail.yourShare, { exact: false })).not.toBeInTheDocument();
  });

  it('a deleted or unknown expense shows a not-found message', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/expenses/00000000-0000-7000-8000-0000000000ff');
    await expectHeading({ name: en.common.expenseNotFound });
  });
});

describe('edit expense (board EditExpense)', () => {
  it('says Save changes and deletes from the trash in the header after confirmation', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const ids = [g.ana, g.ben, g.chloe];
    const draft = {
      ...newExpenseDraft({ date: '2025-11-01', payerId: g.ana, participantIds: ids }),
      title: 'Lunch',
      amount: '30.00',
    };
    const payload = buildExpensePayload(draft, {
      currency: 'GBP',
      groupMemberIds: [...ids, g.dan],
    });
    const created = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    const router = renderAt(`/expenses/${created.entity_id}/edit`);
    expect(await screen.findByRole('button', { name: e.form.saveChanges })).toBeVisible();
    expect(screen.queryByRole('button', { name: e.form.save })).toBeNull();
    const trash = screen.getByRole('button', { name: e.detail.delete });
    await userEvent.click(trash);
    // The sheet (board EditExpenseDelete): the expense, who it moves, undo from Activity.
    const sheet = await screen.findByRole('alertdialog', { name: e.detail.confirmTitle });
    expect(sheet).toHaveTextContent('Lunch');
    expect(sheet).toHaveTextContent('Ana paid · split 3 ways');
    expect(sheet).toHaveAccessibleDescription(
      `${e.detail.sheetBalances('Ana, Ben and Chloe')} ${e.detail.sheetUndo}`,
    );
    await userEvent.click(within(sheet).getByRole('button', { name: e.detail.sheetClose }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(trash).toHaveFocus();
    await userEvent.click(trash);
    await userEvent.click(await screen.findByRole('button', { name: e.detail.confirmYes }));
    await waitFor(async () => expect((await outboxEvents()).at(-1)?.type).toBe('expense.deleted'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
  });
});
