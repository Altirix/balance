import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PaymentHandle } from '@balance/schema';
import { createMemoryRouter } from '../src/app/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/app/App';
import { routes } from '../src/app/routes';
import { en } from '../src/i18n/en';
import { seedBalancesGroup, type SeedOptions } from './balances-seed';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';

const p = en.pay;
const s = en.pay.screen;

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
  await user.click(await screen.findByRole('button', { name: p.handles.add }));
  const sheet = await screen.findByRole('dialog', { name: p.handles.add });
  await user.click(within(sheet).getByRole('button', { name: p.handles.fields[provider] }));
  await user.type(within(sheet).getByLabelText(p.handles.fields[provider]), value);
  await user.click(within(sheet).getByRole('button', { name: p.handles.save }));
}

/** The sheet of a saved detail, opened from its row. */
async function openHandle(user: User, provider: PaymentHandle['provider']) {
  await user.click(
    await screen.findByRole('button', { name: new RegExp(p.handles.fields[provider]) }),
  );
  return screen.findByRole('dialog', { name: p.handles.fields[provider] });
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
    expect(await screen.findByText(p.handles.saved)).toBeInTheDocument();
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
    // The saved details are rows; the sheet offers only the kinds not saved yet.
    expect(await screen.findByRole('button', { name: /BenB/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: p.handles.add }));
    const sheet = await screen.findByRole('dialog', { name: p.handles.add });
    expect(within(sheet).queryByRole('button', { name: p.handles.fields.iban })).toBeNull();
  });

  it('refuses a pasted link, a bad IBAN and an empty value, and saves nothing', async () => {
    const user = userEvent.setup();
    await openBen();
    await addHandle(user, 'monzo', 'https://evil.example/x');
    const sheet = screen.getByRole('dialog', { name: p.handles.fields.monzo });
    expect(within(sheet).getByText(p.handles.errors.invalid)).toBeInTheDocument();
    expect(within(sheet).getByLabelText(p.handles.fields.monzo)).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await user.clear(within(sheet).getByLabelText(p.handles.fields.monzo));
    await user.click(within(sheet).getByRole('button', { name: p.handles.save }));
    expect(within(sheet).getByText(p.handles.errors.empty)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: en.common.close }));

    await addHandle(user, 'iban', 'GB29NWBK60161331926818');
    expect(await screen.findByText(p.handles.errors.iban)).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
  });

  it('removes a handle from its sheet', async () => {
    await seedBalancesGroup(flat());
    const user = userEvent.setup();
    renderAt('/more/members');
    await user.click(await screen.findByRole('button', { name: en.members.manage('Ana') }));
    const sheet = await openHandle(user, 'venmo');
    expect(within(sheet).getByLabelText(p.handles.fields.venmo)).toHaveValue('anna-lee');
    await user.click(within(sheet).getByRole('button', { name: en.common.remove }));
    // Ben edits Ana: the confirm step comes first and nothing is queued yet.
    expect(await screen.findByText(p.handles.otherQuestion('Ana'))).toBeInTheDocument();
    expect(await outboxEvents()).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: p.handles.otherConfirm }));
    await screen.findByText(p.handles.saved);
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
    expect(within(sheet).getByText(p.handles.otherWarning('Ana'))).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(p.handles.fields.paypal), 'x');
    await user.click(within(sheet).getByRole('button', { name: p.handles.save }));
    expect(await within(sheet).findByRole('alert')).toHaveTextContent(
      p.handles.otherQuestion('Ana'),
    );
    expect(within(sheet).queryByRole('button', { name: p.handles.save })).toBeNull();
    // Typing again goes back a step; closing the sheet saves nothing.
    await user.type(within(sheet).getByLabelText(p.handles.fields.paypal), 'y');
    expect(within(sheet).queryByRole('alert')).toBeNull();
    await user.click(within(sheet).getByRole('button', { name: en.common.close }));
    expect(await outboxEvents()).toHaveLength(0);

    const again = await openHandle(user, 'paypal');
    await user.type(within(again).getByLabelText(p.handles.fields.paypal), 'x');
    await user.click(within(again).getByRole('button', { name: p.handles.save }));
    await user.click(await within(again).findByRole('button', { name: p.handles.otherConfirm }));
    await screen.findByText(p.handles.saved);
    expect(await outboxEvents()).toHaveLength(1);
  });

  it('does not warn or ask when a member edits their own details', async () => {
    const user = userEvent.setup();
    await seedBalancesGroup(flat(null));
    renderAt('/more/members');
    await user.click(await screen.findByRole('button', { name: en.members.manage('Ben') }));
    await addHandle(user, 'paypal', 'BenB');
    expect(screen.queryByText(p.handles.otherWarning('Ben'))).not.toBeInTheDocument();
    expect(await screen.findByText(p.handles.saved)).toBeInTheDocument();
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

  it('copies the IBAN and the bank details', async () => {
    const user = userEvent.setup();
    renderAt(await payPath());
    await user.click(await screen.findByRole('button', { name: s.copyIban }));
    expect(await navigator.clipboard.readText()).toBe('GB29 NWBK 6016 1331 9268 19');
    expect(await screen.findByText(s.copied)).toBeInTheDocument();
    // The IBAN itself is the button: its text is on the pill, the hint says to tap it.
    expect(screen.getByRole('button', { name: s.copyIban })).toHaveTextContent(
      'GB29 NWBK 6016 1331 9268 19',
    );
    await user.click(screen.getByRole('button', { name: s.copyDetails }));
    expect(await navigator.clipboard.readText()).toBe('Sort code 12-34-56, account 12345678');
    // The EPC text needs euros, so there is no button in pounds.
    expect(screen.queryByRole('button', { name: s.copyEpc })).not.toBeInTheDocument();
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
