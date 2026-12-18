import { activityEntry, addExpense, createGroup, openTab } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

test('a new group on a wide window keeps its side cards inside the side column', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/group');
  // A new group's side column holds the invite card, whose link is far longer than the column.
  await expect(page.getByRole('button', { name: /^Copy group link/ })).toBeVisible();

  const overflow = await page.evaluate(() => {
    const side = document.querySelector('.app-side');
    if (side === null) return ['no side column'];
    const edge = side.getBoundingClientRect().right;
    return [...side.querySelectorAll('.card-section, .home-card')]
      .filter((card) => card.getBoundingClientRect().right > edge + 0.5)
      .map((card) => card.id || card.className);
  });
  expect(overflow, 'cards wider than the side column').toEqual([]);
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
});

test('opening expenses beside the list on a wide window keeps the list where it was', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  for (let i = 1; i <= 10; i += 1)
    await addExpense(page, { title: `Shop ${i}`, amount: `${i}.00` });
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/expenses');
  const oldest = page.getByRole('link', { name: /^Shop 1\b/ });
  await oldest.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  expect(before, 'the list is taller than the window').toBeGreaterThan(0);

  await oldest.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 1' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
  // The panel floats in the window beside the scrolled list, right under the header, even at the
  // end of the list.
  const gap = await page.evaluate(() => {
    const header = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
    return (document.querySelector('.desk-panel')?.getBoundingClientRect().top ?? -1) - header;
  });
  expect(gap).toBeGreaterThanOrEqual(-1);

  await page.getByRole('link', { name: /^Shop 2\b/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 2' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);

  // Escape closes the panel and leaves the list where it was.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 2' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/expenses$/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(before);
});

test('an expense opened from Activity is brought into view in the list beside it, and marked', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  for (let i = 1; i <= 10; i += 1)
    await addExpense(page, { title: `Shop ${i}`, amount: `${i}.00` });
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/activity');
  // The oldest expense is last in the list, far below a short window.
  await activityEntry(page, /added Shop 1\b/).click();
  await page
    .getByRole('region', { name: /^What changed · / })
    .getByRole('link', { name: /Shop 1\b/ })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 1' })).toBeVisible();

  const row = page.getByRole('link', { name: /^Shop 1\b/ });
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(row).toBeInViewport({ ratio: 1 });
  // In full view: clear of the header that floats over the top of the page.
  const gap = await row.evaluate((el) => {
    const header = document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? 0;
    return el.getBoundingClientRect().top - header;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  await expect(page.locator('.expense-row[aria-current]')).toHaveCount(1);
});

test('a long expense title beside the list wraps clear of the edit and close buttons', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  const title = 'Energy · 26th Oct. 2026 - 25th Nov. 2026 electricity and gas';
  await addExpense(page, { title, amount: '354.88' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/expenses');
  await page.getByRole('link', { name: /^Energy\b/ }).click();
  const heading = page.getByRole('heading', { level: 1, name: title });
  await expect(heading).toBeVisible();

  const titleBox = await heading.boundingBox();
  const editBox = await page.getByRole('link', { name: 'Edit expense' }).boundingBox();
  const closeBox = await page.getByRole('link', { name: 'Close' }).boundingBox();
  if (titleBox === null || editBox === null || closeBox === null) throw new Error('not drawn');
  // The title wraps (it is taller than one line) and every line ends before the buttons.
  const lines = await heading.evaluate((h) => {
    const range = document.createRange();
    range.selectNodeContents(h);
    return [...range.getClientRects()].map((r) => ({
      right: r.right,
      top: r.top,
      bottom: r.bottom,
    }));
  });
  for (const button of [editBox, closeBox]) {
    const beside = lines.filter((l) => l.bottom > button.y && l.top < button.y + button.height);
    for (const line of beside) expect(line.right).toBeLessThanOrEqual(button.x);
  }
  expect(titleBox.height).toBeGreaterThan(30);
});

test('an expense open beside the list never scrolls sideways', async ({ newDevice, watch }) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Rent', amount: '1395.00' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/expenses');
  await page.getByRole('link', { name: /^Rent\b/ }).click();
  await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();

  const panel = page.locator('.desk-panel');
  const width = await panel.evaluate((p) => ({ scroll: p.scrollWidth, client: p.clientWidth }));
  expect(width.scroll).toBeLessThanOrEqual(width.client);
});

test('a payment in the Expenses list opens as a form beside it on a wide window, and × closes it', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Taxi', amount: '20.00', paidBy: 'Ben' });
  await openTab(page, 'Balances');
  await page.getByRole('link', { name: /^Pay Ben / }).click();
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/expenses');
  await page.getByRole('link', { name: /^Ana paid Ben/ }).click();
  await expect(page).toHaveURL(/\/expenses\/payments\//);
  // The list stays beside the payment, which opens like Edit expense: a form with Save in view.
  await expect(page.getByRole('link', { name: /^Taxi\b/ })).toBeVisible();
  await expect(page.getByText('Ana paid Ben £ 10.00')).toBeVisible();
  const form = page.locator('.desk-panel');
  await expect(form.getByRole('button', { name: 'Save changes' })).toBeInViewport();
  const listBox = await page.locator('.app-desk__main').boundingBox();
  const formBox = await form.boundingBox();
  expect(listBox && formBox && listBox.x + listBox.width <= formBox.x).toBe(true);
  await expect(page.locator('.desk-panel__scrim')).toHaveCount(0);

  await page.getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/expenses$/);
  await expect(page.getByText('Ana paid Ben £ 10.00')).toHaveCount(0);
});

/** Elements that stick out of their card on the right: text or boxes too wide for their place. */
function overflowingCards() {
  const out: string[] = [];
  for (const card of document.querySelectorAll('.split-card')) {
    const edge = card.getBoundingClientRect().right;
    for (const el of card.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > edge + 0.5) out.push(`${el.className}: ${el.textContent}`);
    }
  }
  return out;
}

test('large amounts stay inside the Summary cards, on one line', async ({ newDevice, watch }) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Deposit', amount: '17551.28' });
  await addExpense(page, { title: 'Sofa', amount: '2274.32' });
  // Utilities (suggested for Thames Water) has sub-categories, so its row has a chevron.
  await addExpense(page, { title: 'Thames Water', amount: '74.00' });
  await openTab(page, 'Summary');
  await expect(page.getByRole('heading', { name: 'By member' })).toBeVisible();
  expect(await page.evaluate(overflowingCards)).toEqual([]);
  // Amounts and shares line up in columns, with or without a chevron on the row.
  const ends = await page.evaluate(() =>
    ['.cat-bar__amount', '.cat-bar__share'].map((selector) => [
      ...new Set(
        [...document.querySelectorAll(`.cat-bars:not(.cat-bars--subs) > li > * > ${selector}`)].map(
          (el) => Math.round(el.getBoundingClientRect().right),
        ),
      ),
    ]),
  );
  expect(await page.locator('.cat-bar__chevron').count()).toBeGreaterThan(0);
  expect(ends.map((column) => column.length)).toEqual([1, 1]);
  // "paid £19,825.60" keeps to one line: its row is no taller than a row with a short amount.
  const heights = await page
    .locator('.member-rows tbody tr')
    .evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
  expect(new Set(heights).size).toBe(1);

  // The week the expenses are in, opened from its total beside the calendar.
  await page.locator('.heat__week:not(.heat__week--none)').first().click();
  await expect(page.locator('.month-bars')).toBeVisible();
  expect(await page.evaluate(overflowingCards)).toEqual([]);
});

test('a large total on the group card keeps clear of the expense count beside it', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Deposit', amount: '1234567.89' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/group');
  const stats = page.getByRole('region', { name: 'The group' }).locator('dd');
  await expect(stats.first()).toContainText('1,234,567.89');

  // The space between one number's text and the next (not their columns, which text can spill out of).
  const gaps = await stats.evaluateAll((numbers) =>
    numbers
      .map((dd) => {
        const range = document.createRange();
        range.selectNodeContents(dd);
        return range.getBoundingClientRect();
      })
      .flatMap((box, i, boxes) => (i === 0 ? [] : [box.left - (boxes[i - 1]?.right ?? 0)])),
  );
  expect(gaps).toHaveLength(2);
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(8);
});

test("a scan's New expense on a wide window gives out the items in place, with no Assign items screen", async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/group/scan');
  await page.getByRole('button', { name: 'Enter the items by hand' }).click();
  const item = page.getByRole('region', { name: 'Item', exact: true });
  await item.getByLabel('Item name').fill('Tea');
  await item.getByRole('textbox', { name: 'Total' }).fill('3.50');
  await item.getByRole('button', { name: 'Save item' }).click();
  await page.getByRole('button', { name: 'Use these items' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();

  // The people and the items are in the form: nothing to open.
  await expect(page.getByRole('button', { name: 'Open items' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Choosing items for' })).toBeVisible();
  const tea = page.getByRole('button', { name: /^Tea, / });
  // The row's start, by its tick: the member toggles sit on the row too.
  await tea.click({ position: { x: 12, y: 12 } });
  await expect(tea).toHaveAttribute('aria-pressed', 'true');

  // Edit opens the item beside the form, which stays on screen.
  await page.getByRole('button', { name: 'Change Tea' }).click();
  await item.getByRole('textbox', { name: 'Total' }).fill('4.00');
  await expect(page.getByLabel('Amount', { exact: true })).toHaveValue('4.00');
  await expect(page.getByRole('heading', { level: 1, name: 'New expense' })).toBeVisible();
  await item.getByRole('button', { name: 'Done' }).click();
  await expect(item).toHaveCount(0);
});

test('a new item beside the receipt on a wide window is saved into the list', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/group/scan');
  await page.getByRole('button', { name: 'Enter the items by hand' }).click();
  // On a wide window the item is a column beside the list, not a sheet over it.
  const item = page.getByRole('region', { name: 'Item', exact: true });
  await item.getByLabel('Item name').fill('Tea');
  await item.getByRole('textbox', { name: 'Total' }).fill('3.50');
  // Not in the list until it is saved.
  await expect(page.getByText('Tea', { exact: true })).toHaveCount(0);
  await item.getByRole('button', { name: 'Save item' }).click();
  await expect(item).toHaveCount(0);
  await expect(page.getByText('Tea', { exact: true })).toBeVisible();
});

test('the header tabs stay in the same place on every tab of a wide window', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/group');
  const tabs = page.getByRole('navigation', { name: 'Group' });
  const places = new Set<number>();
  // Balances and Expenses have an action in the header (share, add); the others have none.
  for (const tab of ['Balances', 'Expenses', 'Activity', 'Summary', 'More']) {
    await tabs.getByRole('link', { name: tab }).click();
    await expect(tabs.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page');
    const box = await tabs.boundingBox();
    places.add(Math.round(box?.x ?? -1));
  }
  expect(places.size).toBe(1);
});

test('a form footer ends at the bottom edge, with no space under it, on a short screen', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  const footerEdge = () =>
    page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const footer = document.querySelector('.form-actions')?.getBoundingClientRect();
      const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
      // Under the footer: the tab bar's gap on a phone, the window's edge on desktop.
      return (nav?.top ?? innerHeight) - (footer?.bottom ?? 0);
    });

  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/more/members');
    await page.getByRole('button', { name: 'Manage Ben' }).click();
    await page.getByLabel('Name').fill('Benny');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
    const gap = await footerEdge();
    expect(gap, `space under the footer at ${size.width}px`).toBeGreaterThanOrEqual(0);
    expect(gap, `space under the footer at ${size.width}px`).toBeLessThanOrEqual(24);
  }
});

test('on a wide window Back leads the header in one slot, and the group name stays put', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 720 });
  // A page of its own with Back: the print summary (More's pages and the details open in a panel
  // beside their list instead).
  await page.goto('/more/export/print');
  const header = page.getByRole('banner');
  const back = header.getByRole('link', { name: 'Back to your data' });
  // The group name that leads the header (the print summary's title is the group's name too).
  const group = header.locator('.app-brand__name').filter({ visible: true });
  const backBox = await back.boundingBox();
  const groupBox = await group.boundingBox();
  expect(backBox, 'Back in the header').not.toBeNull();
  expect(groupBox, 'group name in the header').not.toBeNull();
  expect(backBox!.x + backBox!.width).toBeLessThanOrEqual(groupBox!.x);

  await page.goto('/group');
  // A tab's Back (to the previous screen) sits in the same slot.
  const tabBack = header.getByRole('link', { name: 'Back to previous screen' });
  await expect(tabBack).toBeVisible();
  expect((await tabBack.boundingBox())?.x).toBe(backBox!.x);
  const topLevel = await group.boundingBox();
  // Where the title's text starts (its "/ " is drawn before it), not where its box starts.
  const title = header.locator('.page-header__title').filter({ visible: true });
  const textX = () =>
    title.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect().x;
    });
  const titleX = await textX();
  await page.goto('/expenses');
  await expect(title).toHaveText(/expenses/i);
  // Polled: right after the route changes, the title can be measured before it is laid out
  // (CI once read x 0).
  await expect
    .poll(textX, { message: 'title right after the name on every screen' })
    .toBeCloseTo(titleX, 0);
  expect(topLevel!.x, 'group name in the same place as on a screen with Back').toBeCloseTo(
    groupBox!.x,
    0,
  );
});

test('Edit expense opens beside a narrower list on a wide window, with Save in view', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  for (let i = 1; i <= 8; i += 1) await addExpense(page, { title: `Shop ${i}`, amount: `${i}.00` });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/expenses');
  const list = page.locator('.app-desk__main');
  await page.getByRole('link', { name: /^Shop 3\b/ }).click();
  // Measured once the expense is open: the screen changes a frame after the tap (a screen move).
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 3' })).toBeVisible();
  const listBeside = (await list.boundingBox())?.width ?? 0;

  await page.getByRole('link', { name: 'Edit expense' }).click();
  const form = page.locator('.desk-panel');
  await expect(form.getByRole('button', { name: 'Save changes' })).toBeInViewport();
  // The list stays beside the form, narrower than beside an open expense, and in reach.
  const listBox = await list.boundingBox();
  const formBox = await form.boundingBox();
  expect(listBox && formBox && listBox.x + listBox.width <= formBox.x).toBe(true);
  expect(listBox?.width ?? 0).toBeLessThan(listBeside);
  await expect(page.locator('.desk-panel__scrim')).toHaveCount(0);

  // Opening another expense from the list leaves the untouched form.
  await page.getByRole('link', { name: /^Shop 5\b/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shop 5' })).toBeVisible();
});

test('the split card stays in place when the Items tab hides the Preset pill', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.goto('/group/add');
  await expect(page.getByRole('button', { name: /^Preset/ })).toBeVisible();
  const top = async () => (await page.getByRole('tab', { name: 'Equal' }).boundingBox())?.y;
  const withPill = await top();
  await page.getByRole('tab', { name: 'Items' }).click();
  await expect(page.getByRole('button', { name: /^Preset/ })).toHaveCount(0);
  expect(await top()).toBe(withPill);
});

test("More's pages open beside the More list on a wide window, and × closes them", async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/more');
  const list = page.locator('.app-desk__main');
  const panel = page.locator('.desk-panel');

  await list.getByRole('link', { name: 'Categories' }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();
  // The More list stays beside the page, with the open page's row marked.
  await expect(list.getByRole('link', { name: 'Categories' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(list.getByRole('link', { name: 'Members' })).not.toHaveAttribute('aria-current');
  const listBox = await list.boundingBox();
  const panelBox = await panel.boundingBox();
  expect(listBox && panelBox && listBox.x + listBox.width <= panelBox.x).toBe(true);

  // A page of a page stays in the panel, and Back goes to its list, not out of the panel.
  await panel.getByRole('link', { name: 'New category' }).first().click();
  await expect(panel.getByRole('heading', { level: 1, name: 'New category' })).toBeVisible();
  await panel.getByRole('link', { name: 'Back' }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Categories' })).toBeVisible();

  // Another row swaps the page in the panel; × closes it and leaves the More list.
  await list.getByRole('link', { name: /^Your data/ }).click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Your data' })).toBeVisible();
  await panel.getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/more$/);
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible();
});

test('a deleted expense opens beside Activity, and a member beside Balances, on a wide window', async ({
  newDevice,
  watch,
}) => {
  const a = await newDevice('A');
  await createGroup(a, { group: 'Flat 12', you: 'Ana', others: ['Ben'] }, watch);
  const page = a.page;
  await openTab(page, 'Expenses');
  await addExpense(page, { title: 'Water bill', amount: '34.60' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/expenses');
  await page.getByRole('link', { name: /^Water bill\b/ }).click();
  await page.getByRole('button', { name: 'Delete expense' }).click();
  await page.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(page.getByRole('button', { name: 'Delete expense' })).toHaveCount(0);

  await page.goto('/activity');
  await page.getByRole('link', { name: 'View deleted Water bill' }).first().click();
  const panel = page.locator('.desk-panel');
  // Activity stays beside the deleted expense, which reads like an expense beside its list.
  await expect(panel.getByText('Deleted, read only.')).toBeVisible();
  await expect(
    page.locator('.app-desk__main').getByRole('link', { name: 'View deleted Water bill' }).first(),
  ).toBeVisible();
  await panel.getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(panel).toHaveCount(0);

  await page.goto('/group');
  await page
    .getByRole('region', { name: 'Balances', exact: true })
    .getByRole('link', { name: /\bBen\b/ })
    .click();
  await expect(panel.getByRole('heading', { level: 1, name: 'Ben' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /^Hi, / })).toBeVisible();
});
