import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { ENV_BASE_URL, ENV_CONTROL_URL, REPO_ROOT } from '../harness/paths.ts';
import {
  addDays,
  addReceiptExtra,
  escapeRegExp,
  leaveSheet,
  openMember,
  openTab,
  parseLink,
  pickCategory,
  pickFormDate,
  pickSubcategory,
  shownLink,
  type GroupLink,
} from '../support/app.ts';

/**
 * Takes the screenshots of the README at phone size (390 x 844, device scale factor 2) and
 * saves them to docs/img/screens. It builds a believable demo group through the real UI, so
 * every picture shows real screens with real data. Run: `pnpm screenshots`.
 */

const OUT = join(REPO_ROOT, 'docs', 'img', 'screens');
const PHONE = { width: 390, height: 844 } as const;
const NOON = 'T12:00:00+01:00';

/** The trip: seven days ending today. Marta is the person holding the first phone. */
const TRIP_DAYS = 6;

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set by global setup`);
  return value;
}

/** Today in the time zone of the demo phones, as `YYYY-MM-DD`. */
function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date());
}

interface Phone {
  page: Page;
  /** Moves the clock of the phone to noon of a day (`YYYY-MM-DD`). */
  setDay: (day: string) => Promise<void>;
}

async function newPhone(browser: Browser, appUrl: string, startDay: string): Promise<Phone> {
  const context = await browser.newContext({
    baseURL: appUrl,
    viewport: PHONE,
    deviceScaleFactor: 2,
    locale: 'en-GB',
    timezoneId: 'Europe/Lisbon',
    permissions: ['clipboard-read', 'clipboard-write'],
    reducedMotion: 'reduce',
  });
  await context.clock.install({ time: new Date(`${startDay}${NOON}`) });
  const page = await context.newPage();
  page.on('pageerror', (error) => {
    throw new Error(`page error: ${error.message}`);
  });
  return {
    page,
    setDay: (day) => context.clock.setSystemTime(new Date(`${day}${NOON}`)),
  };
}

interface ShotOptions {
  /** Scroll the page to this text first (it lands just under the header). */
  scrollTo?: string | RegExp;
  /** Space above the scrolled-to text, in CSS pixels (the header is 56 high). Default 130. */
  offset?: number;
  /** Scroll to the very end of the page, to show that the last item has room under it. */
  scrollToEnd?: boolean;
  /** The sync pill text to wait for (the start of the text). */
  pill?: string;
}

/** Saves one PNG. Waits for the sync pill and for fonts and layout to settle first. */
async function shot(page: Page, name: string, options: ShotOptions = {}): Promise<void> {
  await expect(page.getByRole('status', { name: 'Sync status' })).toHaveText(
    new RegExp(`^${options.pill ?? 'Synced'}`),
  );
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => window.scrollTo(0, 0));
  if (options.scrollToEnd === true) {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  }
  if (options.scrollTo !== undefined) {
    const heading = page.getByText(options.scrollTo, { exact: true }).first();
    const top = await heading.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    await page.evaluate((y) => window.scrollTo(0, y), Math.max(0, top - (options.offset ?? 130)));
  }
  // No focus ring or hover state from the last step in the picture.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' });
}

async function seedRates(days: Record<string, Record<string, string>>): Promise<void> {
  const response = await fetch(`${required(ENV_CONTROL_URL)}/rates`, {
    method: 'POST',
    body: JSON.stringify(days),
  });
  if (!response.ok) throw new Error(`seeding rates failed with status ${response.status}`);
}

/** Creates a group with the form and returns its link. The phone then shows the balances. */
async function createGroup(
  page: Page,
  input: { group: string; currency: string; you: string; others: string[] },
): Promise<GroupLink> {
  await page.goto('/');
  await page.getByRole('link', { name: 'Create group' }).click();
  await page.getByLabel('Group name').fill(input.group);
  await page.getByLabel('Base currency').selectOption(input.currency);
  await page.getByLabel('Your name').fill(input.you);
  for (const [index, name] of input.others.entries()) {
    const field = page.getByLabel(`Member ${index + 1}`);
    await field.fill(name);
    if (index < input.others.length - 1) await field.press('Enter');
  }
  await page.getByRole('button', { name: 'Create group' }).click();
  await expect(page.getByRole('heading', { name: 'Group created' })).toBeVisible();
  const link = parseLink(await shownLink(page));
  await page.getByRole('button', { name: 'Continue to group' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  return link;
}

interface Expense {
  title: string;
  amount: string;
  paidBy: string;
  category: string;
  day: string;
  currency?: string;
  /** Members who do not share this cost. */
  skip?: string[];
  /** Shares split by member (D50). */
  shares?: Record<string, string>;
}

async function openAddExpense(page: Page): Promise<void> {
  await openTab(page, 'Expenses');
  await page
    .getByRole('link', { name: /^Add (the first )?expense$/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
}

/** Fills the Add expense form up to (not including) the save button. */
async function fillExpense(page: Page, e: Expense): Promise<void> {
  await pickCurrency(page, e.currency ?? 'EUR');
  await page.getByLabel('Amount', { exact: true }).fill(e.amount);
  await page.getByLabel('Description').fill(e.title);
  await page.getByLabel('Paid by').selectOption({ label: e.paidBy });
  await pickFormDate(page, e.day);
  await pickCategory(page, e.category);
  // The split card on the form (boards AddExpense, AddExpenseShares).
  for (const name of e.skip ?? []) {
    await page.getByRole('button', { name: `Remove ${name} from the split` }).click();
  }
  if (e.shares !== undefined) {
    await page.getByRole('tab', { name: 'Shares' }).click();
    for (const [member, value] of Object.entries(e.shares)) {
      await page.getByLabel(`${member}: shares`).fill(value);
    }
  }
}

/** The form remembers the last currency, so every expense picks its own. */
async function pickCurrency(page: Page, code: string): Promise<void> {
  const button = page.getByRole('button', { name: /^Currency: / });
  if ((await button.getAttribute('aria-label'))?.includes(code)) return;
  await button.click();
  await page.getByRole('combobox', { name: 'Search currencies' }).fill(code);
  await page.getByRole('option', { name: new RegExp(`${code},`) }).click();
}

async function addExpense(phone: Phone, e: Expense): Promise<void> {
  await phone.setDay(e.day);
  await openAddExpense(phone.page);
  await fillExpense(phone.page, e);
  await phone.page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(phone.page.getByRole('heading', { level: 1, name: 'Expenses' })).toBeVisible();
  await expect(
    phone.page.getByRole('link', { name: new RegExp(`^${escapeRegExp(e.title)}, `) }),
  ).toBeVisible();
}

/** Joins a group on a second phone as `member` ("Who are you?"). */
async function joinAs(page: Page, link: GroupLink, member: string): Promise<void> {
  await page.goto(link.url);
  await expect(page.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await page
    .getByRole('button', { name: new RegExp(`^${escapeRegExp(member)}, member since`) })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
}

/** Closes the "works offline" hint, so it does not take room in the pictures. */
async function dismissHint(page: Page): Promise<void> {
  const button = page.getByRole('button', { name: 'Dismiss' });
  if (await button.isVisible()) await button.click();
}

/** Opens More, then Categories. */
async function openCategories(page: Page): Promise<void> {
  await openTab(page, 'More');
  await page.getByRole('main').getByRole('link', { name: 'Categories', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
}

/** Sets a monthly budget for the whole group, or for a category from its page. */
async function setBudget(page: Page, scope: string, amount: string): Promise<void> {
  await openCategories(page);
  let sheet;
  if (scope === 'Whole group') {
    await page.getByRole('button', { name: /^Whole group/ }).click();
    sheet = page.getByRole('dialog', { name: 'Group budget' });
  } else {
    await page.getByRole('link', { name: new RegExp(`^${escapeRegExp(scope)}`) }).click();
    await page.getByRole('button', { name: /^Monthly budget/ }).click();
    sheet = page.getByRole('dialog', { name: `${scope} budget` });
  }
  await sheet.getByLabel('Amount', { exact: true }).fill(amount);
  await sheet.getByRole('button', { name: 'Save budget' }).click();
  await expect(page.getByText(`The budget for ${scope} was saved.`)).toBeVisible();
}

/** A receipt line: "Pizza, €12.00, Ana". */
function line(page: Page, name: string) {
  return page.getByRole('button', { name: new RegExp(`^${escapeRegExp(name)}, `) });
}

test('README screenshots', async ({ browser }) => {
  await mkdir(OUT, { recursive: true });
  const appUrl = required(ENV_BASE_URL);
  const end = today();
  const day = (offset: number) => addDays(end, offset - TRIP_DAYS);

  await seedRates(
    Object.fromEntries(
      Array.from({ length: TRIP_DAYS + 2 }, (_, i) => [
        addDays(end, i - TRIP_DAYS - 1),
        { GBP: '0.8571', USD: '1.0850' },
      ]),
    ),
  );

  // ---- The Lisbon trip: four friends, EUR, one phone each for the people we need ----
  const marta = await newPhone(browser, appUrl, day(0));
  const { page } = marta;
  const link = await createGroup(page, {
    group: 'Lisbon trip',
    currency: 'EUR',
    you: 'Marta',
    others: ['Tiago', 'Ines', 'Jonas'],
  });
  await dismissHint(page);

  // One custom category of the group, used by one expense below.
  await openTab(page, 'More');
  await page.getByRole('main').getByRole('link', { name: 'Categories', exact: true }).click();
  await page.getByRole('link', { name: 'New category' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Surf lessons');
  await page.getByRole('radio', { name: 'waves' }).click();
  await page.getByRole('button', { name: 'Create category' }).click();
  await expect(page.getByText('The category Surf lessons was added.')).toBeVisible();

  const expenses: Expense[] = [
    {
      title: 'Flights',
      amount: '386.00',
      currency: 'GBP',
      paidBy: 'Tiago',
      category: 'Travel',
      day: day(0),
    },
    { title: 'Airport taxi', amount: '32.50', paidBy: 'Tiago', category: 'Transport', day: day(0) },
    {
      title: 'Apartment in Alfama',
      amount: '540.00',
      paidBy: 'Ines',
      category: 'Accommodation',
      day: day(0),
    },
    { title: 'Groceries', amount: '47.80', paidBy: 'Ines', category: 'Food', day: day(1) },
    {
      title: 'Dinner at Cervejaria',
      amount: '96.40',
      paidBy: 'Tiago',
      category: 'Eating out',
      day: day(1),
    },
    {
      title: 'Tram 28 tickets',
      amount: '15.60',
      paidBy: 'Jonas',
      category: 'Transport',
      day: day(2),
    },
    {
      title: 'Pasteis de nata',
      amount: '12.60',
      paidBy: 'Marta',
      category: 'Eating out',
      day: day(2),
    },
    {
      title: 'Sintra day trip',
      amount: '88.00',
      paidBy: 'Ines',
      category: 'Entertainment',
      day: day(3),
      skip: ['Jonas'],
    },
    {
      title: 'Fado night',
      amount: '120.00',
      paidBy: 'Jonas',
      category: 'Entertainment',
      day: day(4),
    },
    {
      title: 'Souvenirs',
      amount: '45.00',
      currency: 'USD',
      paidBy: 'Ines',
      category: 'Gifts',
      day: day(5),
    },
    { title: 'Beach lunch', amount: '74.20', paidBy: 'Marta', category: 'Eating out', day: day(5) },
    {
      title: 'Surf lesson in Cascais',
      amount: '60.00',
      paidBy: 'Tiago',
      category: 'Surf lessons',
      day: day(5),
    },
  ];
  for (const e of expenses) await addExpense(marta, e);

  // A receipt with items, typed by hand (D50): each line goes to the people who shared it, and the
  // tip is shared in proportion.
  await marta.setDay(day(4));
  await openAddExpense(page);
  await page.getByRole('link', { name: 'Scan receipt' }).click();
  await page.getByRole('button', { name: 'Enter the items by hand' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check the receipt' })).toBeVisible();
  await pickCurrency(page, 'EUR');
  const lines = [
    { name: 'Bacalhau a bras', price: '17.50' },
    { name: 'Polvo grelhado', price: '21.00' },
    { name: 'Arroz de marisco', price: '26.00' },
    { name: 'Vinho verde', price: '18.00' },
    { name: 'Pudim', price: '7.50' },
  ];
  for (const [i, { name, price }] of lines.entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Add line' }).click();
    await page.getByLabel('Item name', { exact: true }).last().fill(name);
    await page.getByLabel('Price', { exact: true }).last().fill(price);
  }
  await page.getByLabel('Description').fill('Dinner at Taberna do Mar');
  await page.getByLabel('Paid by').selectOption({ label: 'Tiago' });
  await page.getByLabel('Date').fill(day(4));
  await page.getByRole('button', { name: 'Save and choose who had what' }).click();
  await page.getByRole('link', { name: 'Back to expense' }).click();
  await page.getByRole('link', { name: 'Edit expense' }).click();
  await pickCategory(page, 'Eating out');
  await page.getByRole('button', { name: 'Open items' }).click();
  const who: Record<string, string[]> = {
    Marta: ['Bacalhau a bras', 'Vinho verde'],
    Tiago: ['Arroz de marisco', 'Vinho verde'],
    Ines: ['Polvo grelhado', 'Vinho verde'],
    Jonas: ['Arroz de marisco', 'Vinho verde', 'Pudim'],
  };
  for (const [member, picked] of Object.entries(who)) {
    // Marta is you on this phone.
    await page
      .getByRole('group', { name: 'Choosing items for' })
      .getByRole('button', { name: member === 'Marta' ? 'You' : member, exact: true })
      .click();
    for (const name of picked) await line(page, name).click();
  }
  await addReceiptExtra(page, 'Tip', '6.00');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Dinner at Taberna do Mar' }),
  ).toBeVisible();

  // Ines on her own phone: she saves her payment details, so the others can pay her.
  const ines = await newPhone(browser, appUrl, day(4));
  await joinAs(ines.page, link, 'Ines');
  await dismissHint(ines.page);
  await openTab(ines.page, 'More');
  await ines.page.getByRole('link', { name: 'Members' }).click();
  await ines.page.getByRole('button', { name: 'Manage Ines' }).click();
  await ines.page.getByLabel('PayPal.me name').fill('InesCosta');
  await ines.page.getByLabel('IBAN', { exact: true }).fill('PT50 0002 0123 1234 5678 9015 4');
  await ines.page.getByRole('button', { name: 'Save payment details' }).click();
  await expect(ines.page.getByText('Payment details saved.')).toBeVisible();

  await openTab(page, 'Expenses');
  await page.getByRole('link', { name: /^Dinner at Taberna do Mar, / }).click();
  await page.getByRole('link', { name: 'Assign items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Assign items' })).toBeVisible();
  await expect(page.getByText('All items are assigned. This receipt counts.')).toBeVisible();
  await shot(page, '07-receipt-assign');

  // ---- Screens of the trip ----
  await marta.setDay(end);
  await page.reload();
  await openTab(page, 'Balances');

  // Add expense with the category field and the split card, then the split editor. Nothing is saved.
  await openAddExpense(page);
  await fillExpense(page, {
    title: 'Cocktails in Bairro Alto',
    amount: '38.00',
    paidBy: 'Marta',
    category: 'Entertainment',
    day: end,
  });
  // The category field and the split card, with the fields above them.
  await shot(page, '02-add-expense', {});
  await page.getByRole('tab', { name: 'Shares' }).click();
  const shares = { Marta: '2', Tiago: '1', Ines: '1', Jonas: '1' };
  for (const [member, value] of Object.entries(shares)) {
    await page.getByLabel(`${member}: shares`).fill(value);
  }
  await shot(page, '03-split-editor', { scrollTo: 'Category', offset: 64 });
  // Add expense is a sheet with no tab bar (D44): leave it with Back.
  await leaveSheet(page);
  await openTab(page, 'Balances');

  // Settle up: the fewest transfers, with what is left after this payment.
  await page.getByRole('link', { name: 'Settle up' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settle up' })).toBeVisible();
  await shot(page, '04-settle-up', { scrollTo: 'Amount to pay', offset: 64 });

  // Pay links with a part payment of 100.00, then Marta marks it as paid. Pay is on the member
  // screen of Ines (D46, D47).
  await leaveSheet(page);
  await openMember(page, 'Ines');
  await page.getByRole('link', { name: /^Pay Ines / }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pay' })).toBeVisible();
  await page.getByLabel('Amount to send').fill('100.00');
  await expect(page.getByRole('link', { name: 'Pay with PayPal' })).toBeVisible();
  await shot(page, '08-pay');
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await page.getByRole('button', { name: 'Yes, mark as paid' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
  await expect(page.getByText('Marta paid Ines')).toBeVisible();

  await shot(page, '01-group-home');
  await openTab(page, 'Expenses');
  await shot(page, '09-expenses', { scrollToEnd: true });
  await openTab(page, 'Activity');
  await shot(page, '05-activity');
  // Monthly budgets are set on the category pages (More, Categories): one for the whole group and
  // one for a category. Summary then shows them in its By category rows.
  await setBudget(page, 'Whole group', '900.00');
  await setBudget(page, 'Surf lessons', '100.00');
  await openCategories(page);
  await shot(page, '13-budget');
  await openTab(page, 'Summary');
  await page.getByRole('button', { name: 'This month' }).click();
  await shot(page, '06-summaries', { scrollTo: 'By category', offset: 70 });

  await openTab(page, 'More');
  await page.getByRole('link', { name: 'Settings and privacy' }).click();
  await page.getByRole('link', { name: 'Export and import' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Export and import' })).toBeVisible();
  await shot(page, '11-export');

  // Offline: one expense saved with no signal waits to sync.
  await openTab(page, 'Expenses');
  await page.context().setOffline(true);
  await addExpense(marta, {
    title: 'Taxi to the airport',
    amount: '28.00',
    paidBy: 'Marta',
    category: 'Transport',
    day: end,
  });
  await shot(page, '10-offline', { pill: 'Offline' });
  await page.context().setOffline(false);

  // ---- A flat with recurring bills ----
  const flat = await newPhone(browser, appUrl, end);
  await createGroup(flat.page, {
    group: 'Flat 3B',
    currency: 'EUR',
    you: 'Marta',
    others: ['Rui', 'Sofia'],
  });
  await dismissHint(flat.page);
  const [year = 0, month = 1] = end.split('-').map(Number);
  const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
  const bills: {
    title: string;
    amount: string;
    every: string;
    category: string;
    sub?: string;
    first: string;
  }[] = [
    { title: 'Rent', amount: '1050.00', every: 'Every month', category: 'Rent', first: nextMonth },
    {
      title: 'Internet',
      amount: '39.90',
      every: 'Every month',
      category: 'Utilities',
      sub: 'Internet',
      first: addDays(nextMonth, 4),
    },
    {
      title: 'Cleaner',
      amount: '30.00',
      every: 'Every week',
      category: 'Household',
      first: addDays(end, 3),
    },
  ];
  await openTab(flat.page, 'More');
  await flat.page.getByRole('link', { name: 'Recurring bills' }).click();
  for (const bill of bills) {
    await flat.page.getByRole('link', { name: 'New recurring bill' }).click();
    await flat.page.getByLabel('Amount', { exact: true }).fill(bill.amount);
    await flat.page.getByLabel('Description').fill(bill.title);
    await flat.page.getByRole('radio', { name: bill.every, exact: true }).check();
    if (bill.sub !== undefined) await pickSubcategory(flat.page, bill.category, bill.sub);
    else await pickCategory(flat.page, bill.category);
    await flat.page.getByLabel('First date').fill(bill.first);
    await flat.page.getByRole('button', { name: 'Save recurring bill' }).click();
    await expect(flat.page.getByText(`The recurring bill ${bill.title} was saved.`)).toBeVisible();
  }
  await openTab(flat.page, 'More');
  await flat.page.getByRole('link', { name: 'Recurring bills' }).click();
  await expect(flat.page.getByRole('heading', { level: 1, name: 'Recurring bills' })).toBeVisible();
  await shot(flat.page, '12-recurring');
});
