import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { categoryById, type PaymentHandle } from '@balance/schema';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type SeedOptions } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';

const p = en.pay;
const h = en.members.handles;
const s = en.pay.screen;
const u = en.members.ukBank;

const HANDLES: PaymentHandle[] = [
  { provider: 'monzo', value: 'anna-lee' },
  { provider: 'revolut', value: 'annalee' },
  { provider: 'paypal', value: 'AnnaLee' },
  { provider: 'venmo', value: 'anna-lee' },
  { provider: 'iban', value: 'GB29NWBK60161331926819' },
  { provider: 'bank', value: 'Sort code 12-34-56, account 12345678' },
];

/** Ana paid 120.00 for the flat. Ben (this device) owes Ana 40.00. */
function flat(handles: PaymentHandle[] | null = HANDLES): SeedOptions {
  return {
    names: ['Ana', 'Ben', 'Chloe'],
    me: 'Ben',
    expenses: [
      {
        title: 'Groceries',
        payers: { Ana: 12000 },
        shares: { Ana: 4000, Ben: 4000, Chloe: 4000 },
      },
    ],
    ...(handles === null ? {} : { handles: { Ana: handles } }),
  };
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<App router={router} />);
  return router;
}

async function payPath(): Promise<string> {
  const seeded = await seedBalancesGroup(flat());
  return `/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`;
}

beforeEach(resetAll);
afterEach(resetAll);

type User = ReturnType<typeof userEvent.setup>;

/** Add a payment detail: the add row, the kind on the sheet, then the value. */
async function addHandle(user: User, provider: PaymentHandle['provider'], value: string) {
  await user.click(await screen.findByRole('button', { name: h.add }));
  const sheet = await screen.findByRole('dialog', { name: h.add });
  await user.click(within(sheet).getByRole('button', { name: h.fields[provider] }));
  await user.type(within(sheet).getByLabelText(h.fields[provider]), value);
  await user.click(within(sheet).getByRole('button', { name: h.save }));
}

/** The sheet of a saved detail, opened from its row. */
async function openHandle(user: User, provider: PaymentHandle['provider']) {
  await user.click(await screen.findByRole('button', { name: new RegExp(h.fields[provider]) }));
  return screen.findByRole('dialog', { name: h.fields[provider] });
}

describe('payment details card (F11-A1, board MemberDetail)', () => {
  async function openBen() {
    await seedBalancesGroup(flat(null));
    const router = renderAt('/more/members');
    await userEvent.click(await screen.findByRole('button', { name: en.members.manage('Ben') }));
    return router;
  }

  it('adds clean handles one at a time with member.updated and keeps the name', async () => {
    const user = userEvent.setup();
    await openBen();
    await addHandle(user, 'iban', 'gb29 nwbk 6016 1331 9268 19');
    expect(await screen.findByText(h.saved)).toBeInTheDocument();
    await addHandle(user, 'paypal', '@BenB');
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(2));
    const events = await outboxEvents();
    expect(events[1]).toMatchObject({
      type: 'member.updated',
      payload: {
        name: 'Ben',
        payment_handles: [
          { provider: 'paypal', value: 'BenB' },
          { provider: 'iban', value: 'GB29NWBK60161331926819' },
        ],
      },
    });
    // The saved details are rows. A second of a kind needs its own nickname.
    expect(await screen.findByRole('button', { name: /BenB/ })).toBeInTheDocument();
    await addHandle(user, 'paypal', 'BenFood');
    const sheet = screen.getByRole('dialog', { name: h.fields.paypal });
    expect(within(sheet).getByText(h.labelTaken)).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(h.label), 'Food');
    await user.click(within(sheet).getByRole('button', { name: h.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(3));
    expect((await outboxEvents())[2]).toMatchObject({
      payload: {
        payment_handles: [
          { provider: 'paypal', value: 'BenB' },
          { provider: 'paypal', value: 'BenFood', label: 'Food' },
          { provider: 'iban', value: 'GB29NWBK60161331926819' },
        ],
      },
    });
    // The row shows the nickname, then the kind.
    expect(await screen.findByRole('button', { name: /BenFood/ })).toHaveTextContent(
      'Food · PayPal.me name',
    );
  });

  it('refuses a pasted link, a bad IBAN and an empty value, and saves nothing', async () => {
    const user = userEvent.setup();
    await openBen();
    await addHandle(user, 'monzo', 'https://evil.example/x');
    const sheet = screen.getByRole('dialog', { name: h.fields.monzo });
    expect(within(sheet).getByText(h.errors.invalid)).toBeInTheDocument();
    expect(within(sheet).getByLabelText(h.fields.monzo)).toHaveAttribute('aria-invalid', 'true');
    await user.clear(within(sheet).getByLabelText(h.fields.monzo));
    await user.click(within(sheet).getByRole('button', { name: h.save }));
    expect(within(sheet).getByText(h.errors.empty)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: en.common.close }));

    await addHandle(user, 'iban', 'GB29NWBK60161331926818');
    expect(await screen.findByText(h.errors.iban)).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('fills a UK bank account from pasted share text and saves its IBAN too', async () => {
    const user = userEvent.setup();
    await openBen();
    await user.click(await screen.findByRole('button', { name: h.add }));
    const pick = await screen.findByRole('dialog', { name: h.add });
    await user.click(within(pick).getByRole('button', { name: h.fields.uk_bank }));
    const sheet = await screen.findByRole('dialog', { name: h.fields.uk_bank });
    // The account name starts as the member's name.
    expect(within(sheet).getByLabelText(u.name)).toHaveValue('Ben');
    await user.click(within(sheet).getByLabelText(u.sortCode));
    await user.paste(
      'Hey, here are my account details:\nAccount name: SAMPLE B\nSort Code: 00-00-00\n' +
        'Account number: 12345678\nBIC: TESTGB2L\nIBAN: GB29 NWBK 6016 1331 9268 19',
    );
    expect(within(sheet).getByLabelText(u.name)).toHaveValue('SAMPLE B');
    expect(within(sheet).getByLabelText(u.account)).toHaveValue('12345678');
    expect(within(sheet).getByText(u.ibanToo)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: h.save }));
    await waitFor(async () => expect(await outboxEvents()).toHaveLength(1));
    expect((await outboxEvents())[0]).toMatchObject({
      type: 'member.updated',
      payload: {
        payment_handles: [
          { provider: 'uk_bank', value: '00-00-00 12345678 SAMPLE B' },
          { provider: 'iban', value: 'GB29NWBK60161331926819' },
        ],
      },
    });
    expect(
      await screen.findByRole('button', { name: /SAMPLE B · 00-00-00 · 12345678/ }),
    ).toBeInTheDocument();
  });

  it('points at a bad sort code and saves nothing', async () => {
    const user = userEvent.setup();
    await openBen();
    await user.click(await screen.findByRole('button', { name: h.add }));
    const pick = await screen.findByRole('dialog', { name: h.add });
    await user.click(within(pick).getByRole('button', { name: h.fields.uk_bank }));
    const sheet = await screen.findByRole('dialog', { name: h.fields.uk_bank });
    await user.type(within(sheet).getByLabelText(u.sortCode), '12');
    await user.type(within(sheet).getByLabelText(u.account), '12345678');
    await user.click(within(sheet).getByRole('button', { name: h.save }));
    expect(within(sheet).getByText(u.errors.sortCode)).toBeInTheDocument();
    expect(within(sheet).getByLabelText(u.sortCode)).toHaveFocus();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('removes a handle from its sheet', async () => {
    await seedBalancesGroup(flat());
    const user = userEvent.setup();
    renderAt('/more/members');
    await user.click(await screen.findByRole('button', { name: en.members.manage('Ana') }));
    const sheet = await openHandle(user, 'venmo');
    expect(within(sheet).getByLabelText(h.fields.venmo)).toHaveValue('anna-lee');
    await user.click(within(sheet).getByRole('button', { name: en.common.remove }));
    // Ben edits Ana: the confirm step comes first and nothing is queued yet.
    expect(await screen.findByText(h.otherQuestion('Ana'))).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: h.otherConfirm }));
    await screen.findByText(h.saved);
    const [event] = await outboxEvents();
    expect(event).toMatchObject({ type: 'member.updated' });
    const list = (event?.payload as { payment_handles: PaymentHandle[] }).payment_handles;
    expect(list.map((h) => h.provider)).toEqual(['monzo', 'revolut', 'paypal', 'iban', 'bank']);
  });
});

describe('editing the details of another member (T2)', () => {
  it('warns, asks to confirm, and saves only after the confirm', async () => {
    const user = userEvent.setup();
    await seedBalancesGroup(flat());
    renderAt('/more/members');
    await user.click(await screen.findByRole('button', { name: en.members.manage('Ana') }));
    const sheet = await openHandle(user, 'paypal');
    expect(within(sheet).getByText(h.otherWarning('Ana'))).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(h.fields.paypal), 'x');
    await user.click(within(sheet).getByRole('button', { name: h.save }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(h.otherQuestion('Ana'));
    expect(within(sheet).queryByRole('button', { name: h.save })).toBeNull();
    // Typing again goes back a step; closing the sheet saves nothing.
    await user.type(within(sheet).getByLabelText(h.fields.paypal), 'y');
    expect(within(sheet).queryByRole('alert')).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: en.common.close }));
    expect(await outboxEvents()).toHaveLength(0);

    const again = await openHandle(user, 'paypal');
    await user.type(within(again).getByLabelText(h.fields.paypal), 'x');
    await user.click(within(again).getByRole('button', { name: h.save }));
    await user.click(await within(again).findByRole('button', { name: h.otherConfirm }));
    await screen.findByText(h.saved);
    expect(await outboxEvents()).toHaveLength(1);
  });

  it('does not warn or ask when a member edits their own details', async () => {
    const user = userEvent.setup();
    await seedBalancesGroup(flat(null));
    renderAt('/more/members');
    await user.click(await screen.findByRole('button', { name: en.members.manage('Ben') }));
    await addHandle(user, 'paypal', 'BenB');
    expect(screen.queryByText(h.otherWarning('Ben'))).not.toBeInTheDocument();
    expect(await screen.findByText(h.saved)).toBeInTheDocument();
  });
});

describe('payment details notice on the Pay screen (T2)', () => {
  async function payPathWith(extra: Partial<SeedOptions>): Promise<string> {
    const seeded = await seedBalancesGroup({ ...flat(), ...extra });
    return `/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`;
  }
  const notice = (author: string, date: string) => s.handlesChanged(author, date, 'Ana');

  it('shows a notice that a screen reader announces when another member set the handle', async () => {
    renderAt(await payPathWith({ handlesBy: 'Chloe', handlesAt: '2025-09-02T10:00:00.000Z' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(notice('Chloe', '2 Sept 2025'));
    expect(alert).toHaveTextContent(s.handlesChangedLabel);
    expect(screen.getByRole('link', { name: s.open(p.providers.monzo) })).toBeInTheDocument();
  });

  it('shows a notice for a recent change by the payee', async () => {
    const recent = new Date(Date.now() - 2 * 86_400_000).toISOString();
    renderAt(await payPathWith({ handlesBy: 'Ana', handlesAt: recent }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Payment details changed by Ana on');
    expect(alert).toHaveTextContent('Check them with Ana before you pay.');
  });

  it('shows no notice for an old change by the payee, but says when it changed', async () => {
    renderAt(await payPath());
    await screen.findByRole('link', { name: s.open(p.providers.monzo) });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(/Payment details last changed by Ana on/)).toBeInTheDocument();
  });

  it('shows no notice when the payee has no details', async () => {
    renderAt(await payPathWith({ handles: {}, handlesBy: 'Chloe' }));
    await screen.findByText(s.noHandles('Ana'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Pay on the member screen (D47)', () => {
  it('shows on the payee screen for the payer', async () => {
    const seeded = await seedBalancesGroup(flat());
    renderAt('/group');
    const heading = await screen.findByRole('heading', {
      level: 2,
      name: en.common.balances,
    });
    const row = within(heading.closest('section') as HTMLElement).getByRole('link', {
      name: /Ana/,
    });
    expect(row).toHaveAttribute('href', `/group/member/${seeded.ids.Ana}`);
    await userEvent.click(row);
    const button = await screen.findByRole('link', { name: /^Pay Ana / });
    expect(button).toHaveAttribute('href', expect.stringMatching(/^\/group\/pay\?from=.+&to=.+/));
  });

  it('opens Settle up instead when the payee has no details (gap 70)', async () => {
    const seeded = await seedBalancesGroup(flat(null));
    renderAt(`/group/member/${seeded.ids.Ana}`);
    await screen.findByRole('heading', { level: 1, name: 'Ana' });
    const link = screen.getByRole('link', { name: /^Pay Ana / });
    expect(link.getAttribute('href')).toMatch(/^\/group\/settle\?/);
  });

  it('is hidden for a member who is not the payer', async () => {
    const seeded = await seedBalancesGroup({ ...flat(), me: 'Ana' });
    renderAt(`/group/member/${seeded.ids.Ben}`);
    await screen.findByRole('heading', { level: 1, name: 'Ben' });
    expect(screen.queryByRole('link', { name: /^Pay / })).not.toBeInTheDocument();
  });
});

describe('Pay screen', () => {
  it('builds a safe link for every provider with the suggested amount', async () => {
    renderAt(await payPath());
    const monzo = await screen.findByRole('link', { name: s.open(p.providers.monzo) });
    expect(monzo).toHaveAttribute('href', 'https://monzo.me/anna-lee/40.00?d=Settling%20up');
    const revolut = screen.getByRole('link', { name: s.open(p.providers.revolut) });
    // The group is in GBP, so Revolut takes minor units.
    expect(revolut).toHaveAttribute('href', 'https://revolut.me/annalee?currency=GBP&amount=4000');
    expect(screen.getByRole('link', { name: s.open(p.providers.paypal) })).toHaveAttribute(
      'href',
      'https://www.paypal.me/AnnaLee/40.00GBP',
    );
    for (const link of screen.getAllByRole('link', { name: /^Pay with / })) {
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link.getAttribute('href')).toMatch(/^https:\/\//);
    }
  });

  it('says why Venmo is not available in pounds', async () => {
    renderAt(await payPath());
    await screen.findByRole('link', { name: s.open(p.providers.monzo) });
    expect(screen.queryByRole('link', { name: s.open(p.providers.venmo) })).not.toBeInTheDocument();
    expect(
      screen.getByText(s.refusal.currency_not_supported(p.providers.venmo, 'GBP')),
    ).toBeInTheDocument();
  });

  it('follows an edited amount in the links', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    const field = await screen.findByLabelText(s.amountLabel);
    expect(field).toHaveValue('40.00');
    await user.clear(field);
    await user.type(field, '12.50');
    expect(screen.getByRole('link', { name: s.open(p.providers.paypal) })).toHaveAttribute(
      'href',
      'https://www.paypal.me/AnnaLee/12.50GBP',
    );
    await user.clear(field);
    await user.type(field, '0');
    expect(screen.queryByRole('link', { name: /^Pay with / })).not.toBeInTheDocument();
  });

  it('copies the IBAN and the bank details from their sheets', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    // Bank details are rows; a row opens a sheet whose line copies itself.
    await user.click(await screen.findByRole('button', { name: /^IBAN/ }));
    let sheet = await screen.findByRole('dialog', { name: p.providers.iban });
    expect(within(sheet).getByRole('button', { name: s.copyIban })).toHaveTextContent(
      'GB29 NWBK 6016 1331 9268 19',
    );
    await user.click(within(sheet).getByRole('button', { name: s.copyIban }));
    expect(await navigator.clipboard.readText()).toBe('GB29 NWBK 6016 1331 9268 19');
    expect(await screen.findByText(s.copied)).toBeInTheDocument();
    // The IBAN itself is the button: its text is on the pill, the hint says to tap it.
    expect(screen.getByRole('button', { name: s.copyIban })).toHaveTextContent(
      'GB29 NWBK 6016 1331 9268 19',
    );
    await user.click(screen.getByRole('button', { name: s.copyDetails }));
    expect(await navigator.clipboard.readText()).toBe('Sort code 12-34-56, account 12345678');
    // The EPC text needs euros, so there is no button in pounds.
    expect(within(sheet).queryByRole('button', { name: s.copyEpc })).not.toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: en.common.close }));
    await user.click(screen.getByRole('button', { name: /^Bank details/ }));
    sheet = await screen.findByRole('dialog', { name: p.providers.bank });
    await user.click(within(sheet).getByRole('button', { name: s.copyDetails }));
    expect(await navigator.clipboard.readText()).toBe('Sort code 12-34-56, account 12345678');
  });

  it('copies each part of a UK bank account from its sheet, or all of them with the IBAN', async () => {
    const user = userEvent.setup();
    const seeded = await seedBalancesGroup(
      flat([
        { provider: 'uk_bank', value: '00-00-00 12345678 Alex Sample' },
        { provider: 'iban', value: 'GB29NWBK60161331926819' },
      ]),
    );
    renderAt(`/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`);
    // The account is a row like on the member screen; it opens the copy sheet.
    await user.click(
      await screen.findByRole('button', { name: /Alex Sample · 00-00-00 · 12345678/ }),
    );
    const sheet = await screen.findByRole('dialog', { name: p.providers.uk_bank });
    await user.click(within(sheet).getByRole('button', { name: u.copyRow(u.sortCode) }));
    expect(await navigator.clipboard.readText()).toBe('00-00-00');
    await user.click(within(sheet).getByRole('button', { name: u.copyRow(u.account) }));
    expect(await navigator.clipboard.readText()).toBe('12345678');
    await user.click(within(sheet).getByRole('button', { name: u.copyAll }));
    expect(await navigator.clipboard.readText()).toBe(
      'Account name: Alex Sample\nSort code: 00-00-00\nAccount number: 12345678\n' +
        'IBAN: GB29 NWBK 6016 1331 9268 19',
    );
    expect(within(sheet).getByText(u.copied)).toBeInTheDocument();
  });

  it('lists every named UK account and suggests the one for what is owed', async () => {
    const user = userEvent.setup();
    const utilities = categoryById('utilities').entityId as PaymentHandle['use_for'];
    const seeded = await seedBalancesGroup({
      ...flat([
        { provider: 'uk_bank', value: '00-00-00 00000001 Alex Sample' },
        {
          provider: 'uk_bank',
          value: '00-00-00 00000002 Alex Sample',
          label: 'Energy',
          use_for: utilities,
        },
      ]),
      expenses: [
        {
          title: 'Electricity',
          categoryId: categoryById('electricity').entityId,
          payers: { Ana: 9000 },
          shares: { Ana: 3000, Ben: 3000, Chloe: 3000 },
        },
      ],
    });
    renderAt(`/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`);
    const energy = await screen.findByRole('button', { name: /^Energy/ });
    expect(energy).toHaveTextContent(en.common.suggested);
    // The suggested account comes first, though it was saved second.
    const rows = within(energy.closest('ul')!).getAllByRole('button');
    expect(rows[0]).toBe(energy);
    const main = screen.getByRole('button', { name: /^UK bank transfer/ });
    expect(main).not.toHaveTextContent(en.common.suggested);
    await user.click(energy);
    const sheet = await screen.findByRole('dialog', { name: 'Energy' });
    await user.click(within(sheet).getByRole('button', { name: u.copyRow(u.account) }));
    expect(await navigator.clipboard.readText()).toBe('00000002');
  });

  it('suggests any kind of detail by its "Use for" category and puts it first', async () => {
    const food = categoryById('food').entityId as PaymentHandle['use_for'];
    const seeded = await seedBalancesGroup({
      ...flat([
        { provider: 'monzo', value: 'anna-lee' },
        { provider: 'paypal', value: 'AnnaLee', use_for: food },
      ]),
      expenses: [
        {
          title: 'Groceries',
          categoryId: categoryById('food').entityId,
          payers: { Ana: 12000 },
          shares: { Ana: 4000, Ben: 4000, Chloe: 4000 },
        },
      ],
    });
    renderAt(`/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`);
    const paypal = await screen.findByRole('link', { name: s.open(p.providers.paypal) });
    const rows = within(paypal.closest('ul')!).getAllByRole('link');
    expect(rows[0]).toBe(paypal);
    expect(paypal).toHaveTextContent(en.common.suggested);
    expect(rows[1]).not.toHaveTextContent(en.common.suggested);
  });

  it('shows a notice when the payee has no details, and still lets you mark as paid', async () => {
    const seeded = await seedBalancesGroup(flat(null));
    renderAt(`/group/pay?from=${seeded.ids.Ben}&to=${seeded.ids.Ana}`);
    expect(await screen.findByText(s.noHandles('Ana'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.common.markAsPaid })).toBeInTheDocument();
  });

  it('shows nothing to pay for an unknown pair', async () => {
    await seedBalancesGroup(flat());
    renderAt('/group/pay?from=x&to=y');
    expect(await screen.findByText(s.noTransfer)).toBeInTheDocument();
  });
});

describe('Mark as paid?', () => {
  it('asks after the member opens a payment app and returns', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    const link = await screen.findByRole('link', { name: s.open(p.providers.monzo) });
    expect(screen.queryByRole('heading', { name: s.promptTitle })).not.toBeInTheDocument();
    await user.click(link);
    expect(screen.getByText(s.afterOpen)).toBeInTheDocument();
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByRole('heading', { name: s.promptTitle })).toBeInTheDocument();
    expect(screen.getByLabelText(s.paidLabel)).toHaveValue('40.00');
  });

  it('records a partial settlement with the edited amount', async () => {
    const user = userEvent.setup();
    const router = renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    const field = await screen.findByLabelText(s.paidLabel);
    expect(field).toHaveValue('40.00');
    await user.clear(field);
    await user.type(field, '15.00');
    expect(screen.getByText(en.balances.settle.remaining(2))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: s.yes }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    const events = await outboxEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'settlement.created',
      payload: { amount: 1500, currency: 'GBP', base_amount: 1500 },
    });
  });

  it('keeps the paid amount when the link amount changes after the prompt opens', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    const paid = await screen.findByLabelText(s.paidLabel);
    await user.clear(paid);
    await user.type(paid, '9.00');
    expect(paid).toHaveValue('9.00');
  });

  it('refuses a bad amount and saves nothing', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    const field = await screen.findByLabelText(s.paidLabel);
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: s.yes }));
    expect(await screen.findByText(en.common.amountErrorEmpty)).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('asks twice for a payment above the balance', async () => {
    const user = userEvent.setup();
    const router = renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    const field = await screen.findByLabelText(s.paidLabel);
    await user.clear(field);
    await user.type(field, '55.00');
    await user.click(screen.getByRole('button', { name: s.yes }));
    expect(await screen.findByText(s.overTitle)).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: s.overYes }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/group'));
    expect(await outboxEvents()).toHaveLength(1);
  });

  it('closes the prompt with Not yet', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: en.common.markAsPaid }));
    await user.click(await screen.findByRole('button', { name: s.notYet }));
    expect(screen.queryByRole('heading', { name: s.promptTitle })).not.toBeInTheDocument();
    expect(
      within(document.body).getByRole('button', { name: en.common.markAsPaid }),
    ).toBeInTheDocument();
  });
});
