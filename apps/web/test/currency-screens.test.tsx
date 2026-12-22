import { everyExpense, computeBalances, project, type ProjectionState } from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '../src/db/store';
import { addExpense } from '../src/features/expenses/data';
import { buildExpensePayload, newExpenseDraft } from '../src/features/expenses/form';
import { storeRates } from '../src/fx/cache';
import { shiftDay } from '../src/group/format';
import { loadState } from '../src/group/local';
import { dateInZone } from '../src/group/events';
import { formatShortDate } from '../src/group/format';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { addEveryoneToSplit, resetAll } from './helpers';
import { findHeroAmount } from './hero-support';
import { renderAt } from './render-at';
import { world } from './world';

const e = en.expenses;
const c = en.currency;
const TODAY = dateInZone('Europe/London');
const YESTERDAY = shiftDay(TODAY, -1);

/** Rates for 1 EUR on one day. EUR to GBP is 0.8571, JPY to GBP is 0.8571 / 162.45. */
const RATES = { GBP: '0.8571', JPY: '162.45', KWD: '0.3358', USD: '1.0850' };

async function seedRates(date: string, quotes: Record<string, string> = RATES) {
  await storeRates(getDb(), { base: 'EUR', days: { [date]: quotes } });
}

beforeEach(() => window.localStorage.clear());
afterEach(async () => {
  window.localStorage.clear();
  await resetAll();
});

async function pickCurrency(user: ReturnType<typeof userEvent.setup>, code: string) {
  await user.click(await screen.findByRole('button', { name: /^Currency: / }));
  await user.type(screen.getByRole('combobox', { name: c.picker.searchLabel }), code);
  await user.click(await screen.findByRole('option', { name: new RegExp(`${code},`) }));
}

async function fillExpense(
  user: ReturnType<typeof userEvent.setup>,
  amount: string,
  title: string,
) {
  await user.type(await screen.findByLabelText(en.common.amount), amount);
  await user.type(screen.getByLabelText(en.common.description), title);
}

async function lastCreated() {
  await waitFor(async () => expect(await outboxEvents()).not.toHaveLength(0));
  const events = await outboxEvents();
  const event = events[events.length - 1];
  if (event?.type !== 'expense.created') throw new Error('wrong type');
  return event.payload;
}

describe('currency picker', () => {
  it('lists common currencies first, searches by code and name, and picks with the keyboard', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    const user = userEvent.setup();
    renderAt('/group/add');
    const button = await screen.findByRole('button', {
      name: c.picker.openLabel('GBP British pound'),
    });
    await user.click(button);
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAccessibleName(c.picker.optionLabel('£', 'GBP', 'British pound'));
    expect(options[1]).toHaveAccessibleName(c.picker.optionLabel('€', 'EUR', 'Euro'));
    expect(screen.getByRole('group', { name: en.common.commonCurrencies })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: en.common.allCurrencies })).toBeInTheDocument();

    const search = screen.getByRole('combobox', { name: c.picker.searchLabel });
    expect(search).toHaveFocus();
    await user.type(search, 'yen');
    // The best match comes first, and Enter picks it.
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName(
      c.picker.optionLabel('¥', 'JPY', 'Japanese yen'),
    );
    expect(search).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[0]!.id);
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('button', { name: c.picker.openLabel('JPY Japanese yen') }),
    ).toHaveFocus();
    expect(screen.queryByRole('combobox', { name: c.picker.searchLabel })).not.toBeInTheDocument();
  });

  it('moves with the arrow keys, closes with Escape, and says when nothing matches', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    const user = userEvent.setup();
    renderAt('/group/add');
    await user.click(await screen.findByRole('button', { name: /^Currency: / }));
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    // GBP is the first common currency, so two steps down is USD.
    expect(
      await screen.findByRole('button', { name: c.picker.openLabel('USD US dollar') }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Currency: / }));
    await user.type(screen.getByRole('combobox', { name: c.picker.searchLabel }), 'qqqq');
    expect(screen.getByText(c.picker.none)).toBeVisible();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('combobox', { name: c.picker.searchLabel })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Currency: / })).toHaveFocus();
  });
});

describe('expense form in another currency', () => {
  it('shows the rate line, converts the total, and saves the foreign amount with its rate', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '40', 'Dinner');

    // Read with the group currency pinned to 1: 1 / 0.8571.
    const pair = '1 GBP = 1.1667 EUR';
    expect(
      // The rate card (board AddExpenseRate).
      await screen.findByText(`${pair} · ${formatShortDate(TODAY, TODAY)} rate`),
    ).toBeVisible();
    expect(screen.getByText(c.rate.converted('£ 34.28'))).toBeVisible();
    // The split rows stay in euros.
    const card = screen.getByRole('list', { name: en.sheets.split.rows });
    expect(within(card).getAllByRole('listitem')[0]).toHaveTextContent('€10.00');

    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload).toMatchObject({
      amount: 4000,
      currency: 'EUR',
      rate: '0.8571',
      rate_source: 'provider',
      rate_date: TODAY,
      base_amount: 3428,
    });
    expect(payload.shares.map((s) => s.base_amount)).toEqual([857, 857, 857, 857]);

    // The list shows both amounts.
    const row = await screen.findByRole('link', { name: /Dinner/ });
    expect(row).toHaveAccessibleName(expect.stringContaining('€\u202f40.00 (£\u202f34.28)'));
    expect(row).toHaveTextContent('£ 34.28');
  });

  it('remembers the last currency for the group on this device', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '12', 'Coffee');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    // The router knows the new place before the page shows it. Wait until the form that was
    // saved has left the page, or the check below would find its currency button, not the new one.
    await waitFor(() => expect(screen.queryByRole('button', { name: e.form.save })).toBeNull());
    await router.navigate('/group/add');
    expect(
      await screen.findByRole('button', { name: c.picker.openLabel('EUR Euro') }),
    ).toBeInTheDocument();
  });

  it('marks a rate from an earlier day as provisional and saves it so', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(YESTERDAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '40', 'Taxi');
    // Board AddExpenseRateProvisional.
    expect(
      await screen.findByText(c.rate.provisionalPill(formatShortDate(TODAY, TODAY))),
    ).toBeVisible();
    expect(screen.getByText('1 GBP = 1.1667 EUR · last rate on this device')).toBeVisible();

    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload).toMatchObject({ rate_source: 'provisional', rate_date: YESTERDAY });

    // The list and the detail screen carry the mark.
    const row = await screen.findByRole('link', { name: /Taxi/ });
    // The row puts ≈ before the group amount (gap 62); its name says it in words.
    expect(row.querySelector('.text-fine')).toHaveTextContent(/^≈ /);
    expect(row).toHaveAccessibleName(new RegExp(en.common.provisionalRate));
    const user2 = userEvent.setup();
    await user2.click(row);
    expect(await screen.findByText(en.common.rateSource)).toBeVisible();
    expect(screen.getByText(c.rate.sourceProvisional)).toBeVisible();
    expect(screen.getByText(c.rate.provisionalBadge)).toBeVisible();
  });

  it('asks for a rate when none is cached, blocks saving, and accepts an own rate', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '40', 'Museum');

    expect(await screen.findByText(c.rate.needsManual)).toBeVisible();
    const field = screen.getByLabelText(c.rate.ownRateLabel('GBP', 'EUR'));
    await user.click(screen.getByRole('button', { name: e.form.save }));
    expect(await screen.findByText(c.rate.saveBlocked)).toBeVisible();
    expect(field).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);

    // 1 GBP = 1.25 EUR is stored the other way round: 1 EUR = 0.8 GBP.
    await user.type(field, '1,25');
    expect(await screen.findByText(c.rate.converted('£ 32.00'))).toBeVisible();
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload).toMatchObject({ rate: '0.8', rate_source: 'manual', base_amount: 3200 });
    expect(payload.rate_date).toBeUndefined();
  });

  it('names a bad own rate and lets the person go back to the automatic rate', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    renderAt('/group/add');
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '40', 'Lunch');
    await user.click(await screen.findByRole('button', { name: c.rate.ownRate }));
    const field = screen.getByLabelText(c.rate.ownRateLabel('GBP', 'EUR'));
    expect(field).toHaveFocus();

    await user.type(field, '0');
    expect(await screen.findByText(c.rate.errors.RATE_INVALID!)).toBeVisible();
    await user.clear(field);
    await user.type(field, '99999999999');
    expect(await screen.findByText(c.rate.errors.RATE_INVALID!)).toBeVisible();
    await user.clear(field);
    await user.type(field, '0.0000000000001');
    expect(await screen.findByText(c.rate.errors.RATE_OUT_OF_RANGE!)).toBeVisible();

    await user.click(screen.getByRole('button', { name: c.rate.useAutomatic }));
    expect(await screen.findByText(c.rate.converted('£ 34.28'))).toBeVisible();
  });

  it('JPY has no decimals and converts with the cross rate', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'JPY');
    const amount = await screen.findByLabelText(en.common.amount);
    await user.type(amount, '48.5');
    expect(screen.getByText(e.form.errors.amountPrecision(0, 'JPY'))).toBeVisible();
    await user.clear(amount);
    await user.type(amount, '4800');
    await user.type(screen.getByLabelText(en.common.description), 'Ramen');
    expect(await screen.findByText(c.rate.converted('£ 25.33'))).toBeVisible();
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload).toMatchObject({ amount: 4800, currency: 'JPY', base_amount: 2533 });
    expect(payload.rate).toBe('0.005276084949');
  });

  it('KWD has 3 decimals', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'KWD');
    const amount = await screen.findByLabelText(en.common.amount);
    await user.type(amount, '12.3456');
    expect(screen.getByText(e.form.errors.amountPrecision(3, 'KWD'))).toBeVisible();
    await user.clear(amount);
    await user.type(amount, '12.345');
    await user.type(screen.getByLabelText(en.common.description), 'Souk');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload.amount).toBe(12345);
    expect(payload.shares.map((s) => s.amount)).toEqual([3087, 3086, 3086, 3086]);
    expect(payload.shares.reduce((n, s) => n + s.base_amount, 0)).toBe(payload.base_amount);
  });

  it('works with several payers: payer lines in euros, base lines add up to the base amount', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/add');
    await addEveryoneToSplit(user);
    await pickCurrency(user, 'EUR');
    await fillExpense(user, '40', 'Villa');
    await user.click(screen.getByRole('button', { name: e.form.payers.addAsPayer('Ben') }));
    // Payer amounts and the head total are in the expense currency (G120).
    expect(document.getElementById('expense-payers-status')).toHaveTextContent(
      /^€ 40\.00 of € 40\.00$/,
    );
    // Ana paid 30.00 and Ben paid 10.00, both in euros.
    const ana = screen.getByLabelText(e.form.payers.amountLabel('Ana'));
    await user.clear(ana);
    await user.type(ana, '30');
    await user.type(screen.getByLabelText(e.form.payers.amountLabel('Ben')), '10');
    await user.click(screen.getByRole('button', { name: e.form.save }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/expenses'));
    const payload = await lastCreated();
    expect(payload.payers.map((p) => p.amount)).toEqual([3000, 1000]);
    expect(payload.payers.reduce((n, p) => n + p.amount, 0)).toBe(4000);
    expect(payload.payers.reduce((n, p) => n + p.base_amount, 0)).toBe(payload.base_amount);
    expect(payload.currency).toBe('EUR');
  });

  it('edits a foreign expense and keeps its saved rate', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const ids = [g.ana, g.ben, g.chloe, g.dan];
    const draft = {
      ...newExpenseDraft({ date: TODAY, payerId: g.ana, participantIds: ids }),
      title: 'Hotel',
      amount: '40',
    };
    const payload = buildExpensePayload(draft, {
      currency: 'EUR',
      groupMemberIds: ids,
      foreign: {
        baseCurrency: 'GBP',
        rate: { status: 'ready', rate: '0.9', source: 'manual', rateDate: null },
      },
    });
    const saved = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    const user = userEvent.setup();
    const router = renderAt(`/expenses/${saved.entity_id}/edit`);
    // A manual rate opens in the own-rate field. The cache would give another rate.
    expect(await screen.findByLabelText(c.rate.ownRateLabel('GBP', 'EUR'))).toHaveValue('1.1111');
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('40.00');
    await user.type(screen.getByLabelText(en.common.description), ' pool');
    await user.click(screen.getByRole('button', { name: e.form.saveChanges }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/expenses/${saved.entity_id}`),
    );
    const events = await outboxEvents();
    const updated = events[events.length - 1];
    if (updated?.type !== 'expense.updated') throw new Error('wrong type');
    expect(updated.payload).toMatchObject({
      title: 'Hotel pool',
      currency: 'EUR',
      rate: '0.9',
      rate_source: 'manual',
      base_amount: 3600,
    });
  });
});

describe('screens with a currency that the list does not know', () => {
  it('shows the plain code for a currency that only core knows', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    const ids = [g.ana, g.ben];
    const draft = {
      ...newExpenseDraft({ date: TODAY, payerId: g.ana, participantIds: ids }),
      title: 'Odd note',
      amount: '10.50',
    };
    const payload = buildExpensePayload(draft, {
      currency: 'BOV',
      groupMemberIds: ids,
      foreign: {
        baseCurrency: 'GBP',
        rate: { status: 'ready', rate: '2', source: 'manual', rateDate: null },
      },
    });
    const saved = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    renderAt('/expenses');
    const row = await screen.findByRole('link', { name: /Odd note/ });
    expect(row).toHaveAccessibleName(expect.stringContaining('BOV\u202f10.50 (£\u202f21.00)'));
    renderAt(`/expenses/${saved.entity_id}/edit`);
    expect(await screen.findByRole('button', { name: c.picker.openLabel('BOV') })).toBeVisible();
  });
});

describe('expense detail in another currency', () => {
  it('shows the amounts, the rate, its source, and its date', async () => {
    const g = await world().member('Dan', { joined: '2025-10-15' }).save();
    await seedRates(TODAY);
    const ids = [g.ana, g.ben];
    const draft = {
      ...newExpenseDraft({ date: TODAY, payerId: g.ana, participantIds: ids }),
      title: 'Tickets',
      amount: '40',
    };
    const payload = buildExpensePayload(draft, {
      currency: 'EUR',
      groupMemberIds: ids,
      foreign: {
        baseCurrency: 'GBP',
        rate: { status: 'ready', rate: '0.8571', source: 'provider', rateDate: TODAY },
      },
    });
    const saved = await addExpense({ groupId: g.groupId, memberId: g.ana }, payload);
    renderAt(`/expenses/${saved.entity_id}`);
    expect(await findHeroAmount('€ 40.00 (£ 34.28)')).toBeVisible();
    const pair = screen.getByRole('button', { name: c.rate.flip('1 GBP = 1.1667 EUR') });
    // A tap reads it the other way round, and the pick holds for every rate.
    await userEvent.setup().click(pair);
    expect(screen.getByText('1 EUR = 0.8571 GBP')).toBeVisible();
    expect(window.localStorage.getItem('balance:rate-direction')).toBe('foreign-first');
    window.localStorage.removeItem('balance:rate-direction');
    expect(screen.getByText(c.rate.sourceProvider)).toBeVisible();
    expect(screen.getByText(c.rate.detailDate).nextElementSibling).toHaveTextContent(
      formatShortDate(TODAY, TODAY),
    );
    expect(screen.getAllByText('€ 20.00 (£ 17.14)').length).toBeGreaterThan(0);
  });
});

describe('settle up in another currency', () => {
  /** Ana paid 120.00 for the three; Ben (this device) owes Ana 40.00. */
  const flat = () =>
    world()
      .expense({
        title: 'Groceries',
        payers: { Ana: 12000 },
        shares: { Ana: 4000, Ben: 4000, Chloe: 4000 },
      })
      .save({ me: 'Ben' });

  async function stateOf(groupId: string): Promise<ProjectionState> {
    return loadState(groupId);
  }

  it('records a payment in euros with the rate, and the balances stay in pounds', async () => {
    const seeded = await flat();
    await seedRates(TODAY);
    const user = userEvent.setup();
    const router = renderAt('/group/settle');
    await pickCurrency(user, 'EUR');
    const field = await screen.findByLabelText(en.balances.settle.amountLabel);
    expect(field).toHaveValue('');
    await user.type(field, '40');
    expect(await screen.findByText(c.rate.converted('£ 34.28'))).toBeVisible();
    // The preview works in the group currency.
    const preview = screen.getByTestId('preview');
    const ben = within(preview).getByText('Ben').closest('li');
    expect(ben?.querySelector('.settle-after__after')).toHaveTextContent('\u2212£ 5.72');

    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    const events = await outboxEvents();
    const event = ClientEvent.parse(events[0]);
    if (event.type !== 'settlement.created') throw new Error('type');
    expect(event.payload).toMatchObject({
      amount: 4000,
      currency: 'EUR',
      rate: '0.8571',
      rate_source: 'provider',
      rate_date: TODAY,
      base_amount: 3428,
    });

    const state = await stateOf(seeded.groupId);
    const balances = computeBalances(everyExpense(state));
    expect(balances.get(seeded.ids.Ben!)).toBe(-4000 + 3428);
    expect([...balances.values()].reduce((n, v) => n + v, 0)).toBe(0);
    expect(project(seeded.events, seeded.groupId).group?.data.base_currency).toBe('GBP');
    // The payment's row on Balances names both amounts.
    expect(
      await screen.findByRole('link', { name: /^Ben paid Ana €.40\.00 \(£.34\.28\), / }),
    ).toBeInTheDocument();
  });

  it('needs a rate when none is cached, and records a provisional rate from an earlier day', async () => {
    await flat();
    const user = userEvent.setup();
    renderAt('/group/settle');
    await pickCurrency(user, 'EUR');
    await user.type(await screen.findByLabelText(en.balances.settle.amountLabel), '40');
    expect(await screen.findByText(c.rate.needsManual)).toBeVisible();
    // No balances after it without a rate: the B7 line asks for the rate.
    expect(screen.getByText(en.balances.settle.previewNeedsRate)).toBeVisible();
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    expect(await screen.findByText(c.settle.needsRate)).toBeVisible();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('records a provisional payment when only an earlier rate is cached', async () => {
    await flat();
    await seedRates(YESTERDAY);
    const user = userEvent.setup();
    const router = renderAt('/group/settle');
    await pickCurrency(user, 'EUR');
    await user.type(await screen.findByLabelText(en.balances.settle.amountLabel), '40');
    expect(
      await screen.findByText(c.rate.provisionalPill(formatShortDate(TODAY, TODAY))),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    const event = ClientEvent.parse((await outboxEvents())[0]);
    if (event.type !== 'settlement.created') throw new Error('type');
    expect(event.payload).toMatchObject({ rate_source: 'provisional', rate_date: YESTERDAY });
    // Its row on Balances marks the pound amount as approximate, as the Expenses list does.
    const row = await screen.findByRole('link', { name: /^Ben paid Ana €.40\.00/ });
    expect(within(row).getByText(/^≈ £/)).toBeVisible();
  });
});

describe('group currency', () => {
  it('shows the group currency in settings, read only', async () => {
    await world().member('Dan', { joined: '2025-10-15' }).save();
    renderAt('/more');
    // A plain row with the code and no › (card-reuse sheet 02).
    const row = await screen.findByText(en.common.groupCurrency);
    expect(row.closest('.more__row')).toHaveTextContent('GBP');
    expect(row.closest('button, a')).toBeNull();
  });
});
