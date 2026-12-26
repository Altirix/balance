import {
  everyExpense,
  computeBalances,
  formatMoney,
  money,
  project,
  simplifyDebts,
} from '@balance/core';
import { ClientEvent } from '@balance/schema';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screensReady } from '../src/app/lazy';
import { getDb } from '../src/db/store';
import { dateInZone } from '../src/group/events';
import { formatShortDate } from '../src/group/format';
import { en } from '../src/i18n/en';
import { GroupHome } from '../src/screens';
import { pickFormDate } from './date-sheet-support';
import { resetAll, expectHeading, chooseOption } from './helpers';
import { renderAt } from './render-at';
import { world } from './world';

const s = en.balances;
const g = en.balances.settle;

async function outboxEvents(): Promise<ClientEvent[]> {
  const rows = (await getDb().outbox.toArray()).sort((a, b) => a.local_order - b.local_order);
  return rows.map((r) => ClientEvent.parse(r.event));
}

/** Ana paid 120.00 for Ana, Ben and Chloe. Ben and Chloe owe Ana 40.00 each. */
const flat = () =>
  world().expense({
    title: 'Groceries',
    payers: { Ana: 12000 },
    shares: { Ana: 4000, Ben: 4000, Chloe: 4000 },
  });

/** Docs 04 section 7.5: A +40.00, B +60.00, C -40.00, D -30.00, E -30.00. */
const section75 = () =>
  world({ members: ['A', 'B', 'C', 'D', 'E'] }).expense({
    title: 'Trip',
    payers: { A: 4000, B: 6000 },
    shares: { C: 4000, D: 3000, E: 3000 },
  });

beforeEach(resetAll);
afterEach(resetAll);

/** The "Balances" list section of the home screen. */
async function balancesSection(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 2, name: en.common.balances });
  return heading.closest('section') as HTMLElement;
}

/** Text of each link in the "Your transfers" card, without the "Settle up" link. */
async function cardLines(): Promise<string[]> {
  const card = await screen.findByRole('region', { name: s.yourTransfers });
  return within(card)
    .getAllByRole('link')
    .filter((l) => l.textContent !== `${en.common.settleUp}›`)
    .map((l) => l.textContent ?? '');
}

describe('balances screen', () => {
  it('shows balances that match core computeBalances', async () => {
    const seeded = await flat().save({ me: 'Ben' });
    renderAt('/group');
    const state = project(seeded.events, seeded.groupId);
    const expected = computeBalances(everyExpense(state));
    const rows = within(await balancesSection()).getAllByRole('listitem');
    expect(rows).toHaveLength(expected.size);
    for (const [id, amount] of expected) {
      const name = state.members[id]?.data.name ?? '';
      const row = rows.find((r) => within(r).queryByText(new RegExp(`^${name}`)))!;
      const digits = formatMoney(money(Math.abs(amount), 'GBP'));
      const sign = amount > 0 ? '+' : amount < 0 ? '−' : '';
      expect(row).toHaveTextContent(`${sign}£ ${digits}`);
    }
  });

  it('greets me and says what I owe the group (board Main)', async () => {
    await flat().save({ me: 'Ben' });
    renderAt('/group');
    await expectHeading({ level: 1, name: 'Hi, Ben' });
    expect(screen.getByText(s.heroOwes)).toBeInTheDocument();
    expect(screen.getAllByText('−£ 40.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/^3 people · GBP · /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: s.shareGroupLink })).toBeInTheDocument();
    // Settle up is in the card head only (13 Dec): no button beside Add expense.
    expect(screen.getAllByRole('link', { name: en.common.settleUp })).toHaveLength(1);
  });

  it('opens the group link as a QR code from the header button', async () => {
    await flat().save({ me: 'Ben' });
    // As the router does before it shows Balances: the sheet's code is in before the first tap.
    await screensReady([<GroupHome key="home" />]);
    renderAt('/group');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: s.shareGroupLink }));
    const sheet = await screen.findByRole('dialog', { name: en.security.link.title });
    expect(await within(sheet).findByRole('img', { name: en.security.link.qrLabel })).toBeVisible();
    expect(
      within(sheet).getByRole('button', { name: en.screens.createGroup.shareCopy }),
    ).toBeVisible();
  });

  it('says the group owes me and lists what I get (board BalancesOwed)', async () => {
    await flat().save({ me: 'Ana' });
    renderAt('/group');
    expect(await screen.findByText(s.heroOwed)).toBeInTheDocument();
    expect(screen.getAllByText('+£ 80.00').length).toBeGreaterThan(0);
    expect(screen.getByText(s.youGet(2))).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: s.receiveLabel('£\u202f40.00', 'Ben') }),
    ).toBeInTheDocument();
  });

  it('lists my transfers, then one line for the others (boards Main, BalancesSquare)', async () => {
    const seeded = await world({ members: ['Ana', 'Ben', 'Chloe', 'Dan', 'Eve', 'Fay'] })
      .expense({ title: 'Dinner', payers: { Ana: 6000 }, shares: { Ben: 3000, Chloe: 3000 } })
      .expense({ title: 'Taxi', payers: { Eve: 2000 }, shares: { Fay: 2000 } })
      .expense({ title: 'Cake', payers: { Ana: 1000 }, shares: { Dan: 1000 } })
      .save({ me: 'Dan' });
    renderAt('/group');
    const state = project(seeded.events, seeded.groupId);
    const core = simplifyDebts(computeBalances(everyExpense(state)));
    const others = core.filter((t) => t.from !== seeded.ids.Dan && t.to !== seeded.ids.Dan);
    expect(others.length).toBe(3);
    expect(await screen.findByText(s.youPay(1))).toBeInTheDocument();
    const lines = await cardLines();
    expect(lines[0]).toBe('You → Ana£\u202f10.00');
    expect(lines.slice(1)).toEqual([s.othersMore(3, true)]);
  });

  it('says nothing for me to pay when I am square and others are not', async () => {
    await world()
      .expense({ title: 'Taxi', payers: { Ana: 2000 }, shares: { Ben: 2000 } })
      .save({ me: 'Chloe' });
    renderAt('/group');
    expect(await screen.findByText(s.heroSquare)).toBeInTheDocument();
    expect(screen.getByText(s.nothingForYou)).toBeInTheDocument();
    expect(await cardLines()).toEqual(['Others: Ben → Ana £\u202f20.00']);
  });

  it('notes when the greedy method is in use', async () => {
    const names = Array.from({ length: 22 }, (_, i) => `M${i + 1}`);
    await world({ members: names })
      .expense({
        title: 'Big party',
        payers: { M1: 2100 },
        shares: Object.fromEntries(names.slice(1).map((n) => [n, 100])),
      })
      .save();
    renderAt('/group');
    expect(await screen.findByText(s.greedyNote(20))).toBeInTheDocument();
  });

  it('invites the others in a new group (board NewGroup)', async () => {
    await world({ members: ['Ana', 'Ben'] }).save();
    renderAt('/group');
    expect(await screen.findByText(s.heroEmpty)).toBeInTheDocument();
    expect(screen.getByText(s.inviteTitle)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Copy group link, / })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.common.addExpense })).toHaveAttribute(
      'href',
      '/group/add',
    );
    expect(screen.queryByRole('link', { name: en.common.settleUp })).not.toBeInTheDocument();
    // No state words on the rows yet, only £\u202f0.00.
    expect(within(await balancesSection()).queryByText(s.settled)).not.toBeInTheDocument();
  });

  it('shows nothing to settle when payments cancel every balance (board Settled)', async () => {
    await flat()
      .settlement({ from: 'Ben', to: 'Ana', amount: 4000, date: '2025-09-02' })
      .settlement({ from: 'Chloe', to: 'Ana', amount: 4000, date: '2025-09-03' })
      .save({ me: 'Ben' });
    renderAt('/group');
    expect(await screen.findByText(s.heroAllSquare)).toBeInTheDocument();
    expect(screen.getByText(s.nothingToSettle)).toBeInTheDocument();
    expect(
      screen.getByText(/^Everyone is even\. Last payment: Chloe → Ana, £ 40\.00 on /),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: s.yourTransfers })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: en.common.settleUp })).not.toBeInTheDocument();
  });

  it('starts each balance row with its member avatar, one tone per member', async () => {
    await flat().save({ me: 'Ben' });
    renderAt('/group');
    // The tone of the decorative avatar in the row that holds `text`.
    const toneIn = (scope: HTMLElement, text: RegExp) =>
      within(scope)
        .getAllByRole('listitem')
        .find((row) => text.test(row.textContent ?? ''))
        ?.querySelector('.member-avatar[aria-hidden="true"]')
        ?.getAttribute('data-tone');
    const balances = await balancesSection();
    // Tones follow join order, as on every other screen (memberTones).
    expect(['Ana', 'Ben', 'Chloe'].map((n) => toneIn(balances, new RegExp(`^.${n}`)))).toEqual([
      '0',
      '1',
      '2',
    ]);
  });

  it('shows the latest expenses in the Recently card, not a loose line', async () => {
    await flat().save({ me: 'Ben' });
    renderAt('/group');
    const recent = await screen.findByRole('region', { name: en.summary.desk.recently });
    expect(within(recent).getByText('Groceries')).toBeInTheDocument();
    expect(screen.queryByText(/^Latest:/)).not.toBeInTheDocument();
  });
});

/** The balance after the payment that the After this payment card shows for a member. */
function afterOf(preview: HTMLElement, name: string): string | null | undefined {
  const row = within(preview).getByText(name).closest('li');
  // The row reads: name, the struck-out balance before, then the balance after (no label of its own).
  return row?.lastElementChild?.textContent;
}

describe('settle up', () => {
  it('opens from a transfer card with from, to and amount filled in', async () => {
    await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    await user.click(await screen.findByRole('link', { name: s.payLabel('Ana', '£\u202f40.00') }));
    expect(
      await screen.findByRole('heading', { name: s.transferText('Ben', 'Ana') }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(g.amountLabel)).toHaveValue('40.00');
    // Ben owes Ana 40.00 and Chloe owes Ana 40.00: this is the first of two transfers.
    expect(screen.getByRole('button', { name: g.positionLabel(g.position(1, 2)) })).toBeVisible();
    expect(screen.getByText(g.changeHint)).toBeVisible();
  });

  it('records a partial payment and leaves a smaller transfer', async () => {
    const seeded = await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    const router = renderAt('/group');
    await user.click(await screen.findByRole('link', { name: s.payLabel('Ana', '£\u202f40.00') }));
    const field = await screen.findByLabelText(g.amountLabel);
    await user.clear(field);
    await user.type(field, '20.00');

    const preview = screen.getByTestId('preview');
    expect(preview).toHaveAttribute('aria-live', 'polite');
    expect(afterOf(preview, 'Ben')).toBe('\u2212£\u202f20.00');
    expect(afterOf(preview, 'Ana')).toBe('+£\u202f60.00');
    expect(within(preview).getByText(g.transfersLeft(2))).toBeInTheDocument();
    // Less than the transfer is a part payment, and the rest of it leads (board SettleUpPartial).
    expect(screen.getByRole('button', { name: g.payAll })).toBeVisible();
    expect(within(preview).getAllByRole('listitem').at(2)).toHaveTextContent(
      `${g.arrow('Ben', 'Ana')} · ${g.restOfThis}£ 20.00`,
    );

    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));

    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    const event = events[0]!;
    expect(event.type).toBe('settlement.created');
    expect(event.base_version).toBe(0);
    expect(event.author_member_id).toBe(seeded.ids.Ben);
    if (event.type !== 'settlement.created') throw new Error('type');
    expect(event.payload).toMatchObject({
      from_member_id: seeded.ids.Ben,
      to_member_id: seeded.ids.Ana,
      amount: 2000,
      base_amount: 2000,
      currency: 'GBP',
      rate: '1',
      method: 'manual',
      settled_date: dateInZone('Europe/London'),
    });

    // The card is recomputed: Ben still owes Ana 20.00, and Chloe 40.00 is among the others.
    expect(
      await screen.findByRole('link', { name: s.payLabel('Ana', '£\u202f20.00') }),
    ).toBeInTheDocument();
    expect(await cardLines()).toContain('Others: Chloe → Ana £\u202f40.00');
  });

  it('warns about over-payment and needs a confirm', async () => {
    await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    const router = renderAt('/group/settle');
    // The Settle up button without a card starts from my first transfer.
    const field = await screen.findByLabelText(g.amountLabel);
    expect(field).toHaveValue('40.00');
    await user.clear(field);
    await user.type(field, '55,00');

    // The amber line under the amount (board SettleUpOver).
    expect(screen.getByText(g.overPill('Ben', false, '£ 40.00', '£ 15.00'))).toBeInTheDocument();

    // The sheet (board SettleUpOverConfirm).
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    const sheet = await screen.findByRole('alertdialog', { name: g.overSheetTitle });
    expect(sheet).toHaveAccessibleDescription(
      g.overSheetFrom('Ben', '£\u202f40.00', '£\u202f15.00'),
    );
    expect(await outboxEvents()).toHaveLength(0);

    await user.click(within(sheet).getByRole('button', { name: g.overSheetClose }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    await user.click(await screen.findByRole('button', { name: g.overSheetYes('£\u202f55.00') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'settlement.created', payload: { amount: 5500 } });
  });

  it('lets me choose payer and receiver', async () => {
    const seeded = await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    const router = renderAt('/group/settle');
    await screen.findByLabelText(g.amountLabel);
    // Choose a payment (board SettleUpPick): another pair than the suggested ones.
    await user.click(screen.getByRole('button', { name: /^Choose a payment/ }));
    await chooseOption(screen.getByLabelText(en.common.from), 'Chloe', user);
    await chooseOption(screen.getByLabelText(en.common.to), 'Ben', user);
    expect(screen.getByRole('radio', { name: /^Chloe → Ana/ })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: g.usePayment }));
    expect(screen.getByRole('heading', { name: s.transferText('Chloe', 'Ben') })).toBeVisible();
    expect(screen.getByRole('button', { name: g.positionLabel(en.common.change) })).toBeVisible();
    expect(screen.getByLabelText(g.amountLabel)).toHaveValue('');
    await user.type(screen.getByLabelText(g.amountLabel), '5');
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    // Chloe owes 40.00 and Ben is owed nothing, so this is an over-payment on the receiver.
    await user.click(await screen.findByRole('button', { name: g.overSheetYes('£\u202f5.00') }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    expect(await outboxEvents()).toMatchObject([
      {
        type: 'settlement.created',
        payload: { from_member_id: seeded.ids.Chloe, to_member_id: seeded.ids.Ben, amount: 500 },
      },
    ]);
  });

  it('shows a message beside the amount and keeps the typed text', async () => {
    await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group/settle');
    const field = await screen.findByLabelText(g.amountLabel);
    await user.clear(field);
    await user.type(field, '1.234');
    expect(screen.getByText(g.amountErrorPrecision(2))).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    expect(field).toHaveValue('1.234');
    expect(await outboxEvents()).toHaveLength(0);
  });
});

describe('payments', () => {
  const withPayment = () =>
    flat().settlement({ from: 'Ben', to: 'Ana', amount: 2500, date: '2025-09-03' });

  it('lists payments on the home screen as the rows of the Expenses list', async () => {
    await withPayment().save({ me: 'Ben' });
    renderAt('/group');
    const payments = await screen.findByRole('region', { name: en.common.payments });
    const link = within(payments).getByRole('link', {
      name: new RegExp(`^${s.paymentLine('Ben', 'Ana', '£.25\\.00')}, `),
    });
    expect(within(link).getByText(en.expenses.list.paymentTitle('Ben', 'Ana'))).toBeInTheDocument();
    expect(within(link).getByText(en.expenses.list.paymentMeta.paid)).toBeInTheDocument();
    // A compact row: no photos, Edit or Delete here. They are on the payment.
    expect(within(payments).queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows payments in the Expenses list as mirrored rows that open the payment', async () => {
    await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/expenses');
    const l = en.expenses.list;
    const label = new RegExp(`^${s.paymentLine('Ben', 'Ana', '£.25\\.00')}, `);
    const link = await screen.findByRole('link', { name: label });
    // Ben is the viewer: the second line says whose side they are on.
    expect(within(link).getByText(l.paymentMeta.paid)).toBeInTheDocument();
    expect(within(link).getByText(l.paymentTitle('Ben', 'Ana'))).toBeInTheDocument();
    // The count adds the payment; the total counts the expenses only.
    expect(screen.getByText(/ · 1 payment$/)).toBeVisible();
    await user.click(link);
    expect(await screen.findByRole('heading', { level: 1, name: en.common.payment })).toBeVisible();
    expect(screen.getByLabelText(en.common.amount)).toHaveValue('25.00');
  });

  it('edits the amount with the right base version', async () => {
    const seeded = await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    const line = s.paymentLine('Ben', 'Ana', '£\u202f25.00');
    await user.click(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${line}, `) }),
    );
    const field = await screen.findByLabelText(en.common.amount);
    expect(field).toHaveValue('25.00');
    await user.clear(field);
    await user.type(field, '30.00');
    await user.click(screen.getByRole('button', { name: en.expenses.form.saveChanges }));

    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    const [event] = await outboxEvents();
    expect(event).toMatchObject({
      type: 'settlement.updated',
      entity_id: seeded.settlementIds[0],
      base_version: 1,
      payload: { amount: 3000, base_amount: 3000, settled_date: '2025-09-03' },
    });
    // The form's own summary line says the same words, so wait for the form to close first.
    await waitFor(() => expect(document.querySelector('.payment-detail')).toBeNull());
    const moved = s.paymentLine('Ben', 'Ana', '£\u202f30.00');
    expect(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${moved}, `) }),
    ).toBeInTheDocument();
  });

  it('deletes a payment after a confirm', async () => {
    const seeded = await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    const line = s.paymentLine('Ben', 'Ana', '£\u202f25.00');
    await user.click(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${line}, `) }),
    );
    await user.click(await screen.findByRole('button', { name: s.deletePayment }));
    const sheet = await screen.findByRole('alertdialog', { name: s.deleteTitle });
    expect(within(sheet).getByText(line.replace('\u202f', ' '))).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
    await user.click(within(sheet).getByRole('button', { name: en.common.keepIt }));
    expect(await outboxEvents()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: s.deletePayment }));
    await user.click(await screen.findByRole('button', { name: s.deleteConfirm }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    expect((await outboxEvents())[0]).toMatchObject({
      type: 'settlement.deleted',
      entity_id: seeded.settlementIds[0],
      base_version: 1,
      payload: {},
    });
    // Back on the home screen, and with no payments the section is gone.
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: en.common.payments })).not.toBeInTheDocument(),
    );
    // The transfer is back to the full 40.00.
    expect(
      await screen.findByRole('link', { name: s.payLabel('Ana', '£\u202f40.00') }),
    ).toBeInTheDocument();
  });

  it('moves a payment to another day, keeping its amount', async () => {
    const seeded = await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    const line = s.paymentLine('Ben', 'Ana', '£\u202f25.00');
    await user.click(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${line}, `) }),
    );
    await screen.findByLabelText(en.common.amount);
    await pickFormDate('2025-09-01');
    await user.click(screen.getByRole('button', { name: en.expenses.form.saveChanges }));

    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    expect((await outboxEvents())[0]).toMatchObject({
      type: 'settlement.updated',
      entity_id: seeded.settlementIds[0],
      payload: { amount: 2500, settled_date: '2025-09-01' },
    });
  });

  it('saves nothing when nothing changed', async () => {
    await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    const line = s.paymentLine('Ben', 'Ana', '£\u202f25.00');
    await user.click(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${line}, `) }),
    );
    await user.click(await screen.findByRole('button', { name: en.expenses.form.saveChanges }));
    await screen.findByRole('heading', { name: en.common.payments });
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('keeps an empty amount from saving and says why', async () => {
    await withPayment().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    const line = s.paymentLine('Ben', 'Ana', '£\u202f25.00');
    await user.click(
      await screen.findByRole('link', { name: (name) => name.startsWith(`${line}, `) }),
    );
    const field = await screen.findByLabelText(en.common.amount);
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: en.expenses.form.saveChanges }));
    expect(field).toHaveAccessibleDescription(en.common.amountErrorEmpty);
    expect(field).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('shows the day of a payment in another currency without a way to move it', async () => {
    await flat()
      .settlement({
        from: 'Ben',
        to: 'Ana',
        amount: 3000,
        date: '2025-09-03',
        currency: 'EUR',
        rate: '0.85',
        baseAmount: 2550,
      })
      .save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group');
    await user.click(await screen.findByRole('link', { name: /^Ben paid Ana / }));
    await screen.findByLabelText(en.common.amount);
    // Its rate is the one of its day, so the day is shown, not a button.
    expect(screen.queryByRole('button', { name: en.common.date })).not.toBeInTheDocument();
    expect(
      screen.getByText(formatShortDate('2025-09-03', dateInZone('Europe/London'))),
    ).toBeVisible();
  });
});

/** M1 paid 70.00. M4 (this device) owes 5.00. Eight members, so lists collapse. */
const big = () =>
  world({ members: ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'] }).expense({
    title: 'Cabin',
    payers: { M1: 7000 },
    shares: { M2: 1000, M3: 2000, M4: 500, M5: 500, M6: 1500, M7: 1000, M8: 500 },
  });

describe('big groups', () => {
  it('shows the five largest balances, the rest behind Show all', async () => {
    await big().save({ me: 'M4' });
    const user = userEvent.setup();
    renderAt('/group');
    const section = await balancesSection();
    const names = () =>
      within(section)
        .getAllByRole('listitem')
        .map((row) => within(row).getByText(/^M\d+( \(you\))?$/).textContent);
    expect(names()).toEqual(['M1', 'M3', 'M6', 'M2', 'M7']);
    // Show all sits under the card, outside the section.
    await user.click(screen.getByRole('button', { name: s.showAll(8) }));
    expect(names()).toEqual(['M1', 'M3', 'M6', 'M2', 'M7', 'M4 (you)', 'M5', 'M8']);
    await user.click(screen.getByRole('button', { name: s.showFewer }));
    expect(names()).toHaveLength(5);
  });

  it('lists my transfer and one line for the others in the card', async () => {
    await big().save({ me: 'M4' });
    renderAt('/group');
    expect(await screen.findByText(s.youPay(1))).toBeInTheDocument();
    const lines = await cardLines();
    expect(lines[0]).toMatch(/^You → M1£/);
    expect(lines.slice(1)).toEqual([s.othersMore(6, true)]);
  });

  it('shows no Show all button for a group of five or fewer', async () => {
    await section75().save({ me: 'A' });
    renderAt('/group');
    await balancesSection();
    expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
  });
});

describe('payments list', () => {
  /** The flat, and Ben paid Ana 1.00 on 1 Sep, 2.00 on 2 Sep, and so on for `days` days. */
  const paidOn = (days: number) => {
    const w = flat();
    for (let day = 1; day <= days; day += 1) {
      w.settlement({ from: 'Ben', to: 'Ana', amount: 100 * day, date: `2025-09-0${day}` });
    }
    return w.save({ me: 'Ben' });
  };

  /** The Expenses rows of payments: "Ben paid Ana £1.00, 1 Sept". */
  const paymentRows = () => screen.queryAllByRole('link', { name: /^Ben paid Ana .*, / });

  it('shows the latest three and a link to all of them in Expenses', async () => {
    await paidOn(5);
    const user = userEvent.setup();
    renderAt('/group');
    const heading = await screen.findByRole('heading', { name: en.common.payments });
    const section = heading.closest('section') as HTMLElement;
    expect(within(section).getAllByRole('link')).toHaveLength(3);
    // The newest first: 5.00 on 5 Sep.
    expect(within(section).getAllByRole('link')[0]).toHaveAccessibleName(
      /^Ben paid Ana £\u202f5\.00, /,
    );
    await user.click(screen.getByRole('link', { name: s.allPayments(5) }));
    // Expenses, searched for payments: every payment and no expense.
    await screen.findByRole('heading', { name: en.common.expenses, level: 1 });
    expect(screen.getByRole('searchbox', { name: en.search.lists.expenses.label })).toHaveValue(
      'is:payment',
    );
    await waitFor(() => expect(paymentRows()).toHaveLength(5));
    expect(screen.getByText(/^5 payments$/)).toBeVisible();
  });

  it('has no All payments link for three payments or fewer', async () => {
    await paidOn(3);
    renderAt('/group');
    await screen.findByRole('heading', { name: en.common.payments });
    expect(screen.queryByRole('link', { name: /^All payments/ })).not.toBeInTheDocument();
  });

  it('opens one payment from Expenses and goes back to the payments search', async () => {
    await paidOn(5);
    const user = userEvent.setup();
    renderAt('/group');
    await user.click(await screen.findByRole('link', { name: s.allPayments(5) }));
    await waitFor(() => expect(paymentRows()).toHaveLength(5));
    await user.click(screen.getByRole('link', { name: /^Ben paid Ana £\u202f1.00, / }));
    expect(await screen.findByRole('heading', { name: en.common.payment })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: en.common.back }));
    await screen.findByRole('heading', { name: en.common.expenses, level: 1 });
    expect(screen.getByRole('searchbox', { name: en.search.lists.expenses.label })).toHaveValue(
      'is:payment',
    );
    await waitFor(() => expect(paymentRows()).toHaveLength(5));
  });

  it('deletes a payment opened from Expenses and goes back there', async () => {
    await paidOn(5);
    const user = userEvent.setup();
    renderAt('/expenses');
    await user.click(await screen.findByRole('link', { name: /^Ben paid Ana £\u202f1.00, / }));
    await user.click(await screen.findByRole('button', { name: s.deletePayment }));
    await user.click(await screen.findByRole('button', { name: s.deleteConfirm }));
    await screen.findByRole('heading', { name: en.common.expenses, level: 1 });
    await waitFor(() => expect(paymentRows()).toHaveLength(4));
  });
});

describe('settle up when everyone is settled', () => {
  it('shows one positive state and a link to payments, with no form', async () => {
    await flat()
      .settlement({ from: 'Ben', to: 'Ana', amount: 4000, date: '2025-11-02' })
      .settlement({ from: 'Chloe', to: 'Ana', amount: 4000, date: '2025-11-05' })
      .save({ me: 'Ben' });
    renderAt('/group/settle');
    expect(await screen.findByText(g.settledTitle)).toBeInTheDocument();
    // The newest payment (board SettleUpSettled).
    const last = screen.getByRole('region', { name: g.lastPayment });
    expect(last).toHaveTextContent(/^Last paymentChloe → Ana · .*£ 40\.00$/);
    expect(screen.getByRole('link', { name: g.viewPayments })).toHaveAttribute('href', '/expenses');
    expect(screen.queryByRole('button', { name: en.common.markAsPaid })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(g.amountLabel)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.common.backToBalances })).toHaveAttribute(
      'href',
      '/group',
    );
  });

  it('has a back control and an action bar on the form', async () => {
    await flat().save({ me: 'Ben' });
    renderAt('/group/settle');
    await screen.findByLabelText(g.amountLabel);
    expect(screen.getByRole('link', { name: en.common.backToBalances })).toHaveAttribute(
      'href',
      '/group',
    );
    const bar = screen.getByRole('button', { name: en.common.markAsPaid }).closest('.form-actions');
    expect(bar).not.toBeNull();
  });
});

describe('settle up with no amount (board SettleUpNoAmount)', () => {
  it('says to enter an amount, leaves the preview empty and turns Mark as paid off', async () => {
    await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group/settle');
    const field = await screen.findByLabelText(g.amountLabel);
    // 0.00: the hint, the empty preview, and Mark as paid off (board SettleUpNoAmount).
    await user.clear(field);
    await user.type(field, '0.00');
    expect(screen.getByText(en.common.amountErrorEmpty)).toBeInTheDocument();
    expect(screen.getByText(g.previewNeedsAmount)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.common.markAsPaid })).toBeDisabled();
  });
});

describe('settle up when the save fails (board SettleUpFailed)', () => {
  it('keeps the amount, says why and turns the button into Try again', async () => {
    await flat().save({ me: 'Ben' });
    const user = userEvent.setup();
    renderAt('/group/settle');
    const field = await screen.findByLabelText(g.amountLabel);
    await user.clear(field);
    await user.type(field, '12.50');
    const failing = vi
      .spyOn(getDb(), 'transaction')
      .mockRejectedValueOnce(new Error('disk full') as never);
    await user.click(screen.getByRole('button', { name: en.common.markAsPaid }));
    expect(await screen.findByRole('alert')).toHaveTextContent(g.saveFailed);
    expect(field).toHaveValue('12.50');
    failing.mockRestore();
    // Try again saves the same payment.
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }));
    await waitFor(async () => {
      const kinds = (await outboxEvents()).map((e) => e.type);
      expect(kinds).toContain('settlement.created');
    });
  });
});
