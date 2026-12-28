import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Browser, Locator, Page, Route } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  fixtureDaysAgo,
  fixtureFile,
  loadDesignFixture,
  receiptPictures,
  type DesignBill,
  type DesignExpense,
  loadDesignMap,
  matcher,
  type DesignElement,
  type DesignScreen,
} from '@balance/tools-ci/design-map';
import {
  addExpense,
  addPaymentDetail,
  pasteInto,
  createGroup,
  downloadFile,
  joinAs,
  pill,
  addReceiptExtra,
  chooseItemsFor,
  enterReceiptByHand,
  openSplitOf,
  receiptLine,
  expenseRow,
  leaveSheet,
  pickFormDate,
  saveExpense,
  openMember,
  openTab,
  startFlat,
  pickCurrency,
  categorySheetOpener,
  pickInSheet,
  syncByReload,
  chooseOption,
  SCREEN_BACK,
  withPushService,
} from '../support/app.ts';
import { saveScanned } from '../support/scanned.ts';
import { captureDesign as sideBySide } from '../support/design-shots.ts';
import { expect, test, type Device, type Watch } from '../support/fixtures.ts';
import { installImageFixtures } from '../support/image-fixtures.ts';
import { htmlPdf } from '../support/receipt-pdf.ts';

/*
 * Each board in docs/design/screens.json lists what it shows. This spec opens the screen in the app
 * and looks for each element. A missing element fails (softly, so one run lists them all). An element marked `drift` (the app does
 * not match the board yet) is reported, and fails once the app shows it, so its note goes.
 *
 * With DESIGN_COMPARE_DIR set (CI sets it), it also saves one picture per
 * screen: the app on the left, the board on the right, for a person to compare before merge.
 * DESIGN_SHOTS_DIR and DESIGN_THEMES: see support/design-shots.ts.
 */

/** Gets the page to a state; may return a step that undoes what it changed on the server. */
type Reach = (page: Page) => Promise<void | (() => Promise<void>)>;

/** The PIN the settings-pin states set and remove again. */
const PIN = '246810';

/** The data the boards show (design/fixture.json): the app is seeded with it. */
const FIXTURE = loadDesignFixture();

/** The phone and desktop boards' sizes; `wide` screens are taken at the desktop one. */
const { phone: PHONE, desktop: DESKTOP } = FIXTURE.viewports;

// Every device's clock stands at the boards' time, and its window is a board's size.
test.use({ frozenClock: FIXTURE.clock, phone: PHONE });

/** More, then Categories, from wherever the last state left the page. */
async function openCategories(page: Page): Promise<void> {
  await tab(page, 'More');
  await page.getByRole('main').getByRole('link', { name: 'Categories', exact: true }).click();
}

/** How many sheets (dialogs and alert dialogs) are open. */
async function openSheets(page: Page): Promise<number> {
  return (await page.getByRole('dialog').count()) + (await page.getByRole('alertdialog').count());
}

/** Opens a tab, first coming back into the group from a page outside it (the start page). */
async function tab(page: Page, name: Parameters<typeof openTab>[1]): Promise<void> {
  // A sheet that an earlier state opened closes first.
  if ((await openSheets(page)) > 0) await page.keyboard.press('Escape');
  // Escape reaches a sheet only while focus is in it; else leave the page.
  if ((await openSheets(page)) > 0) await page.goto('/group');
  if ((await page.getByRole('navigation', { name: 'Group' }).count()) === 0)
    await page.goto('/group');
  await openTab(page, name);
}

/** Import from another app with the fixture's file: step 2, matching the members. */
async function importMembers(page: Page): Promise<void> {
  await importFile(page, FIXTURE.importFile.path);
}

/** Step 3: the rates for the file's other currencies. */
async function importRates(page: Page): Promise<void> {
  await importMembers(page);
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('heading', { name: /^Rates to / }).waitFor();
}

/** The second phone of the group (the fixture's `secondPhone`), set when the group is made. */
let secondPhone: Page | undefined;

/** The second phone saves its member's payment details from the fixture. */
async function savePaymentDetails(): Promise<void> {
  const page = secondPhone;
  const name = FIXTURE.group.secondPhone;
  const details = FIXTURE.paymentDetails[name] ?? [];
  if (page === undefined || details.length === 0) return;
  await moreLink(page, 'Members');
  await page.getByRole('button', { name: `Manage ${name}` }).click();
  for (const detail of details) await addPaymentDetail(page, detail);
  await expect(pill(page)).toHaveText('Synced');
}

/** More, then one of its links, from wherever the last state left the page. */
async function moreLink(page: Page, name: string): Promise<void> {
  await tab(page, 'More');
  await page
    .getByRole('main')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .first()
    .click();
  await page.getByRole('heading', { level: 1 }).first().waitFor();
}

/** The More tab, which holds the group's settings rows. */
async function openSettings(page: Page): Promise<void> {
  await tab(page, 'More');
  await page.getByRole('heading', { level: 1, name: 'More' }).waitFor();
}

/** Opens the Notifications row and turns reminders on, as its boards show; the undo turns them off. */
async function openNotifications(page: Page, row: 'button' | 'link'): Promise<() => Promise<void>> {
  await withPushService(page);
  await page.getByRole(row, { name: /^Notifications/ }).click();
  const reminders = page.getByRole('switch', { name: 'Reminders to pay' });
  await page.getByText('Reminders to pay').click();
  await expect(reminders).toBeChecked();
  return async () => {
    // The screens after it show the row as Off, and More from its top.
    await page.goto('/more');
    await page.getByRole(row, { name: /^Notifications/ }).click();
    await page.getByText('Reminders to pay').click();
    await expect(reminders).not.toBeChecked();
    await page.goto('/more');
  };
}

/**
 * Starts dragging a file over the window, as the browser does, so the drop card shows. The undo
 * ends the drag outside the window, so nothing opens.
 */
async function dragOver(page: Page, name: string, type: string): Promise<() => Promise<void>> {
  const drag = (eventType: 'dragenter' | 'dragleave') =>
    page.evaluate(
      ([kind, fileName, fileType]) => {
        const data = new DataTransfer();
        data.items.add(new File(['x'], fileName, { type: fileType }));
        const target = document.getElementById('main') ?? document.body;
        target.dispatchEvent(
          new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      },
      [eventType, name, type] as const,
    );
  await drag('dragenter');
  await expect(page.locator('.drop-files')).toBeVisible();
  return async () => {
    await drag('dragleave');
    await expect(page.locator('.drop-files')).toHaveCount(0);
  };
}

/** Group data › Splitwise or Settle Up: the row opens the file picker, and the file the import. */
async function importFile(page: Page, path: string): Promise<void> {
  await moreLink(page, 'Group data');
  await page.getByLabel('Splitwise or Settle Up', { exact: true }).setInputFiles({
    name: basename(path),
    mimeType: 'text/csv',
    buffer: readFileSync(fixtureFile(path)),
  });
  await page.getByRole('heading', { level: 1, name: 'Import from another app' }).waitFor();
  await page.getByRole('heading', { name: 'Match the members' }).waitFor();
}

/** The Summary tab with its period control: an opened view closes first (gap 98). */
async function summaryPeriods(page: Page): Promise<void> {
  await tab(page, 'Summary');
  const close = page.getByRole('button', { name: 'Close, back to periods' });
  if ((await close.count()) > 0) await close.click();
}

/**
 * Assign items with the boards' receipt (ScanManualEdit and on): Bacalhau 2x for you and Ben,
 * Vinho verde, Sardinhas, and a tax of 2.60 and a tip of 6.00 on an amount of 38.00.
 */
async function threeItems(page: Page, extras = true): Promise<void> {
  await newExpense(page, '38.00');
  await page.getByRole('tab', { name: 'Items' }).click();
  await page.getByRole('button', { name: 'Add item' }).click();
  await typeItem(page, 'Bacalhau 2x', '12.40');
  await typeItem(page, 'Vinho verde', '6.90');
  await typeItem(page, 'Sardinhas', '18.50');
  const bacalhau = page.getByRole('button', { name: /^Bacalhau 2x, / });
  await bacalhau.click();
  await chooseItemsFor(page, 'Ben');
  await bacalhau.click();
  await chooseItemsFor(page, 'Ana');
  if (!extras) return;
  await addReceiptExtra(page, 'Tax', '2.60');
  await addReceiptExtra(page, 'Tip', '6.00');
}

/** Add expense from Balances, with the amount and description typed in when given. */
/**
 * The form's Scan receipt pill. On a wide window the form is a panel over Balances, whose own
 * Scan receipt link stays in the page behind it.
 */
async function scanFromForm(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Scan receipt', description: /^Take a photo/ }).click();
}

async function newExpense(
  page: Page,
  amount?: string,
  description?: string,
  everyone = true,
): Promise<void> {
  await tab(page, 'Balances');
  await page.getByRole('link', { name: 'Add expense' }).first().click();
  if (amount !== undefined) await page.getByLabel('Amount', { exact: true }).fill(amount);
  if (description !== undefined) await page.getByLabel('Description').fill(description);
  // A new expense starts with nobody in the split (board AddExpense); the others share it.
  if (everyone) await page.getByRole('button', { name: 'Add everyone to the split' }).click();
}

/**
 * Types one item on the Items tab in its sheet (board ScanItemsSheet). An empty price leaves the
 * sheet open with only the name typed.
 */
async function typeItem(page: Page, name: string, price: string): Promise<void> {
  await page.getByRole('button', { name: 'Add item' }).click();
  const sheet = page.getByRole('dialog', { name: 'Item' });
  await sheet.getByLabel('Item name').fill(name);
  if (price === '') return;
  await sheet.getByRole('textbox', { name: 'Total' }).fill(price);
  await sheet.getByRole('button', { name: 'Save item' }).click();
}

/**
 * The scan draft the Scanned receipt boards after ScanItemsList build on, typed by hand on Scan
 * receipt: Latte, Croissant ×3, Club Sandwich and a tax of 2.07.
 */
async function scannedByHand(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Enter the items by hand' }).click();
  const sheet = page.getByRole('dialog', { name: 'Item' });
  for (const [i, [name, price, quantity]] of (
    [
      ['Latte', '3.50', 1],
      ['Croissant', '8.25', 3],
      ['Club Sandwich', '8.95', 1],
    ] as const
  ).entries()) {
    if (i > 0) await page.getByRole('button', { name: 'Add item' }).click();
    await sheet.getByLabel('Item name').fill(name);
    for (let n = 1; n < quantity; n += 1) {
      await sheet.getByRole('button', { name: 'One more' }).click();
    }
    await sheet.getByRole('textbox', { name: 'Total' }).fill(price);
    await sheet.getByRole('button', { name: 'Save item' }).click();
  }
  await addReceiptExtra(page, 'Tax', '2.07');
}

/** "Use these items" from the boards' Scanned receipt, with its description (ScanItemsForm). */
async function scannedForm(page: Page): Promise<void> {
  await reopenScan(page);
  await page.getByRole('button', { name: 'Use these items' }).click();
  await page.getByLabel('Description').fill('Corner Cafe');
  // A focused field drops the save footer out of its floating place; the board shows it floating.
  await page.getByLabel('Description').blur();
}

/**
 * The boards' Scanned receipt with its items given out (ScanItemsAssign): Latte to you, Croissant ×3 to you
 * and Ben. The draft is kept between states, so a row is tapped only when it lacks the person.
 */
async function scannedAssign(page: Page): Promise<void> {
  await reopenScan(page);
  const open = page.getByRole('button', { name: 'Open items' });
  if (await open.isVisible()) await open.click();
  await page.getByRole('heading', { level: 1, name: 'Scanned receipt' }).waitFor();
  const give = async (name: string, item: string) => {
    await chooseItemsFor(page, name);
    const row = page.getByRole('button', { name: new RegExp(`^${item}, `) });
    if (!(await row.getAttribute('aria-label'))?.includes(name)) await row.click();
  };
  await give('Ben', 'Croissant');
  await give('Ana', 'Latte');
  await give('Ana', 'Croissant');
}

/** An item's sheet from the boards' Scanned receipt, scrolled to its Who had it card. */
async function openWho(page: Page, item: string): Promise<Locator> {
  await scannedAssign(page);
  await page.getByRole('button', { name: `Change ${item}` }).click();
  const who = page
    .getByRole('dialog', { name: 'Item' })
    .getByRole('region', { name: 'Who had it' });
  await who.scrollIntoViewIfNeeded();
  return who;
}

/**
 * The detail of Groceries with its bill kept as two photos (board ExpenseDetailPhotos): the
 * fixture's `groceries` receipt (docs/design/receipts).
 */
async function expenseWithPhotos(page: Page): Promise<void> {
  await openExpense(page, 'Groceries');
  const photos = receiptPictures('groceries', FIXTURE.receipts.groceries.photos.length);
  // Screens share one group, so the photos of an earlier screen may be there already.
  const saved = page.getByRole('button', { name: /^Open photo / });
  for (let n = (await saved.count()) + 1; n <= photos.length; n++) {
    await page.getByTestId('photo-file-input').setInputFiles(photos[n - 1] ?? '');
    await page.getByRole('button', { name: `Open photo ${n} of ${n}` }).waitFor();
  }
  // Saved photos: wait until both are sent, then back to the top of the screen.
  await expect(page.locator('.photos__dot')).toHaveCount(0);
  await expect(page.getByText('Syncing')).toBeHidden();
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Back into the scan: its draft is kept, so it opens where it was left. */
async function reopenScan(page: Page): Promise<void> {
  await newExpense(page);
  await scanFromForm(page);
  const heading = page.getByRole('heading', {
    level: 1,
    name: /^(Scanned receipt|New expense|Read a receipt)$/,
  });
  await expect(heading).toBeVisible();
  // The first time, the draft is typed by hand (the photo scan boards use a phone of their own).
  if ((await heading.textContent()) === 'Read a receipt') await scannedByHand(page);
}

/** Expenses with this text in the search box. */
async function search(page: Page, text: string): Promise<void> {
  await tab(page, 'Expenses');
  await page.getByRole('searchbox', { name: 'Search expenses' }).fill(text);
  // The list follows the field a moment after the last key; until then it is busy.
  await page.locator('main section[aria-busy="false"]').first().waitFor();
}

/** The detail of one expense, from the Expenses tab. */
async function openExpense(page: Page, title: string): Promise<void> {
  await tab(page, 'Expenses');
  await expenseRow(page, title).click();
}

/** Expenses with an empty search and the Date sheet open. */
async function openDateSheet(page: Page) {
  await search(page, '');
  await page.getByRole('button', { name: 'Date', exact: true }).click();
  return page.getByRole('dialog', { name: 'Date' });
}

/** Balances, then Settle up. */
async function openSettleUp(page: Page) {
  await tab(page, 'Balances');
  await page.getByRole('link', { name: 'Settle up' }).click();
}

/**
 * The scan boards show the reader part way down. Hold its third file until the picture is taken,
 * so the bar stops at the same point in every run instead of wherever the download got to. Returns
 * the release: the held file goes on, and the route lets every later request straight through.
 */
async function holdReader(page: Page): Promise<() => void> {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  // On the context, not the page: once the app's service worker controls the page, the reader
  // files are fetched through it, and only a context route sees those requests.
  await page.context().route('**/det.onnx', async (route: Route) => {
    await held;
    await route.continue();
  });
  // An earlier scan may have kept the reader on this device (the order of screens varies), and
  // then the screen says it is ready instead. Forget the kept copy (Cache Storage `balance-ocr-*`),
  // so the download always runs.
  await page.evaluate(async (prefix) => {
    for (const name of await caches.keys()) if (name.startsWith(prefix)) await caches.delete(name);
  }, 'balance-ocr-');
  return release;
}

/** The reader's bar stopped at the held file. */
async function readerHeld(page: Page): Promise<void> {
  await expect(page.getByRole('status').filter({ hasText: /^Reader 14 of 21 MB$/ })).toBeVisible();
}

const REACH: Record<string, Reach> = {
  'landing-returning': async (page) => {
    await page.goto('/');
  },
  balances: async (page) => {
    await tab(page, 'Balances');
  },
  'add-expense': async (page) => {
    await newExpense(page, undefined, undefined, false);
  },
  'add-expense-sum': async (page) => {
    await newExpense(page, undefined, undefined, false);
    await page.getByLabel('Amount', { exact: true }).fill('12.50+8');
  },
  'add-expense-shares': async (page) => {
    await newExpense(page, '38.00');
    await page.getByRole('tab', { name: 'Shares' }).click();
    await page
      .getByRole('button', { name: /^One share more for/ })
      .first()
      .click();
  },
  'add-expense-more': async (page) => {
    await newExpense(page, '32.40');
    const pill = page.getByRole('button', { name: /^Preset:/ });
    await pill.click();
    await page.getByRole('button', { name: '+ Save this split as a preset…' }).click();
    await page.getByLabel('Preset name').fill('Everyone equally');
    await page.getByRole('button', { name: 'Save preset' }).click();
    await page.getByRole('button', { name: 'Everyone equally' }).click();
    await page.getByRole('button', { name: 'Add Ben as a payer' }).click();
    await page.getByLabel('Ana: amount paid').fill('25.58');
    await pill.click();
  },
  'add-expense-rate-own': async (page) => {
    await newExpense(page);
    await pickCurrency(page, 'USD');
    await page.getByLabel('Amount', { exact: true }).fill('41.20');
    await page.getByLabel('Description').fill('Cocktails in Bairro Alto');
    // CI's rate stub may already give a rate: then the field sits behind "Own rate".
    const own = page.getByLabel('My rate: 1 GBP = how many USD');
    const open = page.getByRole('button', { name: 'Enter my own rate' });
    await expect(own.or(open)).toBeVisible();
    if (!(await own.isVisible())) await open.click();
    await own.fill('1.085');
    // A focused field drops the save footer out of its floating place (room for the phone's
    // keyboard); the board shows the footer floating.
    await own.blur();
  },
  'add-expense-date': async (page) => {
    await newExpense(page, '38.00', 'Cocktails in Bairro Alto');
    await page.getByLabel('Date', { exact: true }).click();
  },
  'add-expense-payers': async (page) => {
    await newExpense(page, '38.00', 'Cocktails in Bairro Alto');
    await page.getByRole('button', { name: 'Add Ben as a payer' }).click();
    await page.getByLabel('Ana: amount paid').fill('30.00');
    await page.getByLabel('Ana: amount paid').blur();
  },
  'add-expense-items': async (page) => {
    await newExpense(page, '38.00');
    await page.getByRole('tab', { name: 'Items' }).click();
    await page.getByRole('button', { name: 'Add item' }).waitFor();
  },
  // The board's items (ScanItemsSheet: Latte, Croissant ×3, Club Sandwich), typed by hand; the
  // Croissant sheet stays open. A typed item has no receipt picture or places, unlike the board.
  'add-expense-items-typing': async (page) => {
    await newExpense(page, '20.70');
    await page.getByRole('tab', { name: 'Items' }).click();
    await page.getByRole('button', { name: 'Add item' }).click();
    await typeItem(page, 'Latte', '3.50');
    await typeItem(page, 'Club Sandwich', '8.95');
    for (const item of ['Latte', 'Club Sandwich']) {
      await page.getByRole('button', { name: new RegExp(`^${item}, `) }).click();
    }
    await typeItem(page, 'Croissant', '');
    const sheet = page.getByRole('dialog', { name: 'Item' });
    for (let n = 1; n < 3; n += 1) await sheet.getByRole('button', { name: 'One more' }).click();
    await sheet.getByRole('textbox', { name: 'Total' }).fill('8.25');
    await sheet.getByRole('textbox', { name: 'Total' }).blur();
  },
  'scan-scanned-clear': async (page) => {
    await reopenScan(page);
    await page.getByRole('button', { name: 'Clear all' }).click();
  },
  'scan-form': scannedForm,
  'scan-form-kept': async (page) => {
    await reopenScan(page);
    const use = page.getByRole('button', { name: 'Use these items' });
    if (await use.isVisible()) await use.click();
    await page.reload();
    await expect(page.getByLabel('Description')).toHaveValue('Corner Cafe');
  },
  'scan-assign': scannedAssign,
  'scan-who': async (page) => {
    await openWho(page, 'Croissant');
  },
  'scan-who-add': async (page) => {
    await openWho(page, 'Club Sandwich');
    await page.getByRole('button', { name: 'Add a person' }).click();
  },
  'scan-who-preset': async (page) => {
    const who = await openWho(page, 'Club Sandwich');
    await who.getByRole('button', { name: /^Preset:/ }).click();
    await page.getByRole('button', { name: 'Everyone equally' }).click();
  },
  'scan-who-big': async (page) => {
    await openWho(page, 'Latte');
    await page.getByRole('button', { name: 'Add a person' }).click();
  },
  'scan-who-big-sheet': async (page) => {
    await openWho(page, 'Latte');
    await page.getByRole('button', { name: 'Add a person' }).click();
    await page.getByRole('button', { name: /^All \d+ members/ }).click();
  },
  'add-expense-items-edit': async (page) => {
    await threeItems(page);
    await page.getByRole('button', { name: 'Change Vinho verde' }).click();
  },
  'add-expense-items-tax': async (page) => {
    await threeItems(page);
    await page.getByRole('button', { name: /^Tax / }).click();
    await page.getByRole('button', { name: 'Some items' }).click();
    // Some items starts on every item: keep the wine only.
    await page.getByRole('checkbox', { name: 'Bacalhau 2x' }).uncheck();
    await page.getByRole('checkbox', { name: 'Sardinhas' }).uncheck();
    await page.getByLabel('Rate %').fill('23');
  },
  'add-expense-items-extras': async (page) => {
    await threeItems(page);
    await page.getByRole('button', { name: 'Add tax, tip or charge' }).click();
  },
  'add-expense-items-charges': async (page) => {
    await threeItems(page, false);
    await addReceiptExtra(page, 'Discount', '2.00');
    await addReceiptExtra(page, 'Tip', '6.00');
    await addReceiptExtra(page, 'Fee or charge', '3.78', true);
    await page.getByRole('textbox', { name: 'Charge name' }).fill('Service charge');
    await page
      .getByRole('group', { name: 'Split it' })
      .getByRole('button', { name: 'Equally' })
      .click();
  },
  'add-expense-add-member': async (page) => {
    await newExpense(page, '38.00');
    await page
      .getByRole('button', { name: /^Remove .* from the split$/ })
      .last()
      .click();
  },
  'add-expense-category': async (page) => {
    await newExpense(page);
    await categorySheetOpener(page).click();
  },
  'settle-up': async (page) => {
    await openSettleUp(page);
  },
  'settle-up-partial': async (page) => {
    await openSettleUp(page);
    await page.getByLabel('Amount to pay').fill('10.00');
    // The focus ring shows only while typing; the board shows the amount typed in.
    await page.getByLabel('Amount to pay').blur();
  },
  'settle-up-over': async (page) => {
    await openSettleUp(page);
    await page.getByLabel('Amount to pay').fill('1000.00');
    // The focus ring shows only while typing; the board shows the amount typed in.
    await page.getByLabel('Amount to pay').blur();
  },
  'settle-up-over-confirm': async (page) => {
    await openSettleUp(page);
    await page.getByLabel('Amount to pay').fill('1000.00');
    await page.getByRole('button', { name: 'Mark as paid' }).click();
  },
  'settle-up-currency': async (page) => {
    await openSettleUp(page);
    await pickCurrency(page, 'USD');
    await page.getByLabel('Amount to pay').fill('20.00');
  },
  'settle-up-photo': async (page) => {
    await openSettleUp(page);
    // Photos are picked on Choose a payment (board SettleUpPick), then shown on Settle up.
    await page.getByRole('button', { name: /^Choose a payment/ }).click();
    await page.evaluate(installImageFixtures);
    const bytes = await page.evaluate(async () =>
      Array.from(await window.imageFixtures.jpeg({ width: 800, height: 600, orientation: 1 })),
    );
    await page
      .getByTestId('photo-file-input')
      .setInputFiles({ name: 'bank.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes) });
    await page.getByRole('button', { name: 'Open photo 1 of 1' }).waitFor();
    await page.getByRole('button', { name: 'Use this payment' }).click();
    await page.getByText('Photo added').waitFor();
  },
  'settle-up-no-amount': async (page) => {
    await openSettleUp(page);
    await page.getByLabel('Amount to pay').fill('0.00');
  },
  'settle-up-pick': async (page) => {
    await openSettleUp(page);
    await page.getByRole('button', { name: /^Choose a payment/ }).click();
  },
  member: async (page) => {
    await tab(page, 'Balances');
    await openMember(page, 'Ben');
  },
  expenses: async (page) => {
    await tab(page, 'Expenses');
  },
  'expenses-search-open': async (page) => {
    await tab(page, 'Expenses');
    await page.getByRole('searchbox', { name: 'Search expenses' }).focus();
  },
  'expenses-search-filtered': async (page) => {
    await search(page, 'paid:me >1');
  },
  'expenses-filter-category': async (page) => {
    await search(page, '');
    await expect(page.getByText(/^1 expense,/)).toBeVisible();
    await page.getByRole('button', { name: 'Category', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Category' });
    await sheet.getByRole('checkbox', { name: /^Food/ }).click();
  },
  'expenses-date-picker': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: 'This week' }).click();
  },
  'expenses-date-picker-day': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: 'Day', exact: true }).click();
    await sheet.getByRole('button', { name: 'Today', exact: true }).click();
  },
  'expenses-date-picker-after': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: 'After', exact: true }).click();
    await sheet.getByRole('button', { name: /^\w{3} 3 / }).click();
  },
  'expenses-date-picker-half': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: /^\w{3} 3 / }).click();
  },
  'expenses-date-picker-months': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: 'Previous month' }).click();
    await sheet.getByRole('button', { name: /^\w{3} 28 / }).click();
    await sheet.getByRole('button', { name: 'Next month' }).click();
    await sheet.getByRole('button', { name: /^\w{3} 3 / }).click();
  },
  'expenses-date-picker-none': async (page) => {
    const sheet = await openDateSheet(page);
    await sheet.getByRole('button', { name: 'Previous month' }).click();
    await sheet.getByRole('button', { name: 'Previous month' }).click();
    await sheet.getByRole('button', { name: /^\w{3} 22 / }).click();
    await sheet.getByRole('button', { name: /^\w{3} 26 / }).click();
  },
  'expenses-filter-paid-by': async (page) => {
    await search(page, '');
    await expect(page.getByText(/^1 expense,/)).toBeVisible();
    await page.getByRole('button', { name: 'Paid by', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Paid by' });
    await sheet.getByRole('checkbox', { name: /^Me \(/ }).click();
    await sheet.getByRole('checkbox', { name: /^Ben/ }).click();
  },
  'expenses-search-mistakes': async (page) => {
    await search(page, 'paid:bob (taxi OR uber');
  },
  'expenses-no-results': async (page) => {
    await search(page, 'in:food OR in:transport >200');
  },
  'expenses-search-suggest': async (page) => {
    await search(page, 'dinner over 30');
  },
  activity: async (page) => {
    await tab(page, 'Activity');
  },
  'activity-undo': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('link', { name: 'Edit expense' }).click();
    await page.getByLabel('Amount', { exact: true }).fill('52.00');
    await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Groceries' })).toBeVisible();
    await tab(page, 'Activity');
    await page.getByRole('button', { name: 'You edited Groceries' }).click();
  },
  summaries: async (page) => {
    await tab(page, 'Summary');
  },
  'summary-year': async (page) => {
    await tab(page, 'Summary');
    await page.getByRole('button', { name: 'This year' }).click();
  },
  'summary-month-opened': async (page) => {
    await summaryPeriods(page);
    await page.getByRole('button', { name: 'This year' }).click();
    await page
      .getByRole('button', { name: /Show its days$/ })
      .last()
      .click();
  },
  'summary-week-opened': async (page) => {
    // × Jun › 1 – 7 Jun: a week opened from This month (gap 98).
    await summaryPeriods(page);
    await page.getByRole('button', { name: 'This month' }).click();
    await page
      .getByRole('button', { name: /^Week of / })
      .first()
      .click();
  },
  'summary-day-opened': async (page) => {
    // × 2026 › Jun › week › day: the path of board SummaryDayOpened.
    await summaryPeriods(page);
    await page.getByRole('button', { name: 'This year' }).click();
    await page
      .getByRole('button', { name: /Show its days$/ })
      .last()
      .click();
    await page
      .getByRole('button', { name: /^Week of / })
      .last()
      .click();
    await page
      .getByRole('region', { name: 'By day' })
      .getByRole('button', { name: /Show its expenses$/ })
      .first()
      .click();
  },
  'summary-custom': async (page) => {
    await summaryPeriods(page);
    await page.getByRole('button', { name: 'Custom' }).click();
  },
  // More's own pages, reached the app's way so their lazy styles load.
  members: async (page) => {
    await moreLink(page, 'Members');
  },
  presets: async (page) => {
    await moreLink(page, 'Presets');
  },
  'preset-editor': async (page) => {
    await moreLink(page, 'Presets');
    await page.getByRole('button', { name: 'New preset' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Rent split');
  },
  recurring: async (page) => {
    await moreLink(page, 'Recurring bills');
  },
  'recurring-editor': async (page) => {
    await moreLink(page, 'Recurring bills');
    await page.getByRole('button', { name: 'New recurring bill' }).click();
    await page.getByRole('button', { name: 'Save recurring bill' }).waitFor();
    await page.getByLabel('Amount', { exact: true }).fill('1200.00');
    await page.getByLabel('Description').fill('Rent');
    // The footer is pinned only while no field has the focus.
    await page.getByLabel('Description').blur();
  },
  export: async (page) => {
    await moreLink(page, 'Group data');
  },
  // A file dragged over More's pages: the drop restores a backup or imports a CSV.
  'drop-data': async (page) => {
    await moreLink(page, 'Group data');
    return dragOver(page, 'payments.csv', 'text/csv');
  },
  // A file dragged over Expenses (or Balances): the drop scans the receipt.
  'drop-receipt': async (page) => {
    await tab(page, 'Expenses');
    return dragOver(page, 'receipt.jpg', 'image/jpeg');
  },
  'print-summary': async (page) => {
    await moreLink(page, 'Group data');
    await page.getByRole('link', { name: /^Open the summary/ }).click();
    await page.getByRole('button', { name: 'Print or save as PDF' }).waitFor();
  },
  // The file step shows only without a handed file (a reload) or for a file it cannot read.
  'import-other': async (page) => {
    await page.goto('/more/import');
    await page.getByRole('heading', { level: 1, name: 'Import from another app' }).waitFor();
  },
  'who-are-you-from-settings': async (page) => {
    await openSettings(page);
    await moreLink(page, 'Members');
    await page.getByRole('button', { name: 'Change who you are' }).click();
    await page.getByRole('heading', { level: 1, name: /^Who are / }).waitFor();
  },
  'expenses-waiting': async (page) => {
    await offline(page);
    await tab(page, 'Expenses');
    await addExpense(page, FIXTURE.offlineExpense);
    await expect(pill(page)).toHaveText(/1 waiting/);
    // Online again after the picture: the expense syncs before the next state.
    return async () => {
      await page.context().setOffline(false);
      await expect(pill(page)).toHaveText('Synced');
    };
  },
  'deleted-item': async (page) => {
    const { title } = FIXTURE.expenses[0] ?? { title: '' };
    await openExpense(page, title);
    await page.getByRole('button', { name: 'Delete expense' }).click();
    await page.getByRole('button', { name: 'Yes, delete it' }).click();
    // The delete steps back from the expense by itself: a goto before it lands is aborted.
    await expect(page.getByRole('button', { name: 'Delete expense' })).toHaveCount(0);
    await tab(page, 'Activity');
    // Every row of the expense links to its deleted page once it is gone.
    await page
      .getByRole('link', { name: `View deleted ${title}` })
      .first()
      .click();
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
  'activity-desktop-deleted': async (page) => {
    await tab(page, 'Activity');
    // The newest entry, the delete, opened beside the list.
    await page.locator('.activity-row__toggle').first().click();
    await page
      .getByRole('region', { name: /^What changed · / })
      .getByText('Deleted, read only.')
      .waitFor();
  },
  'landing-returning-closed': async (page) => {
    const undo = await serverSays(page, { group_creation: 'operator' });
    await page.goto('/');
    await page.getByRole('heading', { level: 1 }).waitFor();
    return undo;
  },
  'import-members': importMembers,
  'import-rates': importRates,
  'import-check': async (page) => {
    await importRates(page);
    for (const [code, rate] of Object.entries(FIXTURE.importFile.rates)) {
      await page.getByLabel(`1 ${code} = how many ${FIXTURE.group.currency}`).fill(rate);
    }
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('heading', { name: 'Repeat bills' }).waitFor();
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('The check passed. The balances match the file.').waitFor();
  },
  'import-repeats': async (page) => {
    await importFile(page, FIXTURE.importRepeatsFile.path);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByRole('heading', { name: 'Repeat bills' }).waitFor();
    // The bills show once the file is checked ("Checking the file" until then).
    await expect(page.getByRole('button', { name: 'Next' })).toBeEnabled();
  },
  'import-check-repeats': async (page) => {
    await REACH['import-repeats']!(page);
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('The check passed. The balances match the file.').waitFor();
  },
  'scan-receipt': async (page) => {
    const release = await holdReader(page);
    await newExpense(page);
    await scanFromForm(page);
    // The scan screen is a lazy chunk: picture it once it is drawn, not the shell before it.
    await expect(page.getByRole('button', { name: 'Enter the items by hand' })).toBeVisible();
    await readerHeld(page);
    // Back from the scan goes to the form, itself a sheet: one step here, the form's after.
    return async () => {
      // The held file goes on now; the route stays, letting every later request straight through.
      release();
      await page.getByRole('banner').getByRole('link', { name: SCREEN_BACK }).first().click();
      await expect(page.getByRole('heading', { name: 'New expense' })).toBeVisible();
    };
  },
  'pay-copy-sheet': async (page) => {
    await tab(page, 'Balances');
    await openMember(page, FIXTURE.group.secondPhone);
    await page
      .getByRole('link', { name: new RegExp(`^Pay ${FIXTURE.group.secondPhone} `) })
      .click();
    await page.getByRole('button', { name: /^Food/ }).click();
    await page.getByRole('dialog', { name: 'Food' }).waitFor();
  },
  pay: async (page) => {
    // Saved here, after the Activity boards and before the PIN states (which lock that phone out).
    await savePaymentDetails();
    await page.reload();
    await tab(page, 'Balances');
    await openMember(page, FIXTURE.group.secondPhone);
    await page
      .getByRole('link', { name: new RegExp(`^Pay ${FIXTURE.group.secondPhone} `) })
      .click();
    await page.getByRole('heading', { level: 1, name: 'Pay' }).waitFor();
  },
  refund: async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('link', { name: 'Refund' }).click();
    await page.getByRole('button', { name: 'Save refund' }).waitFor();
  },
  'activity-empty': async (page) => {
    await tab(page, 'Activity');
    await page.getByRole('searchbox', { name: 'Search activity' }).fill('is:payment');
    // The search applies after a pause: wait for its chip and empty state, not the typing.
    await page.getByText('No activity matches').waitFor();
    await page
      .getByRole('button', { name: /Payments/ })
      .first()
      .waitFor();
  },
  'not-found': async (page) => {
    await page.goto('/no-such-page');
  },
  'settings-pin': async (page) => {
    await openSettings(page);
    await page.getByRole('button', { name: /^Group PIN/ }).click();
  },
  'settings-pin-set': async (page) => {
    // Set a PIN through the sheet, then open it again without the "PIN set" notice.
    await REACH['settings-pin']!(page);
    const sheet = page.getByRole('dialog', { name: 'Group PIN' });
    await sheet.getByLabel('New PIN').fill(PIN);
    await sheet.getByLabel('Type it again').fill(PIN);
    await sheet.getByRole('button', { name: 'Set PIN' }).click();
    await sheet.getByRole('heading', { name: 'Change PIN' }).waitFor();
    await sheet.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: /^Group PIN/ }).click();
  },
  'settings-pin-remove': async (page) => {
    await REACH['settings-pin']!(page);
    const sheet = page.getByRole('dialog', { name: 'Group PIN' });
    await sheet.getByRole('button', { name: 'Remove PIN' }).click();
    // Remove the PIN again, so the states after this one see a group without one.
    return async () => {
      await page.getByRole('button', { name: /^Group PIN/ }).click();
      await sheet.getByRole('button', { name: 'Remove PIN' }).click();
      await sheet.getByLabel('Current PIN').fill(PIN);
      await sheet.getByRole('button', { name: 'Remove PIN' }).first().click();
      await sheet.getByRole('heading', { name: 'Set a PIN' }).waitFor();
      await sheet.getByRole('button', { name: 'Close' }).click();
    };
  },
  'settings-link': async (page) => {
    await openSettings(page);
    await page.getByRole('button', { name: /^Group link/ }).click();
    await page.getByRole('img', { name: 'QR code of the group link' }).waitFor();
  },
  'settings-link-new': async (page) => {
    await REACH['settings-link']!(page);
    const sheet = page.getByRole('dialog', { name: 'Group link' });
    await sheet.getByRole('button', { name: 'Get a new link' }).click();
  },
  'settings-notifications': async (page) => {
    await openSettings(page);
    return openNotifications(page, 'button');
  },
  'settings-leave': async (page) => {
    await openSettings(page);
    await page.getByRole('button', { name: /^Leave group on this device/ }).click();
  },
  'settings-delete': async (page) => {
    await openSettings(page);
    await page.getByRole('button', { name: /^Delete group/ }).click();
  },
  'balances-desktop': async (page) => {
    await page.goto('/group');
    await page.getByRole('heading', { name: 'Recently' }).waitFor();
  },
  'add-expense-desktop': async (page) => {
    await REACH['balances-desktop']!(page);
    await page.getByRole('link', { name: 'Add expense' }).click();
    await page.getByRole('heading', { level: 1, name: 'New expense' }).waitFor();
  },
  'scan-panel-desktop': async (page) => {
    await REACH['add-expense-desktop']!(page);
    // The scan starts in the same panel, in place of New expense.
    const release = await holdReader(page);
    await page.locator('.desk-panel').getByRole('link', { name: /^Scan/ }).click();
    await page.getByRole('heading', { level: 1, name: 'Read a receipt' }).waitFor();
    await readerHeld(page);
    return async () => release();
  },
  'settle-up-desktop': async (page) => {
    await REACH['balances-desktop']!(page);
    await page.getByRole('link', { name: 'Settle up' }).click();
    await page.getByRole('heading', { level: 1, name: 'Settle up' }).waitFor();
  },
  'activity-desktop': async (page) => {
    await page.goto('/activity');
    // The newest change, opened beside the list.
    await page.locator('.activity-row__toggle').first().click();
    await page.getByRole('region', { name: /^What changed · / }).waitFor();
  },
  'summary-desktop': async (page) => {
    await page.goto('/summaries');
    await page.getByRole('heading', { name: 'By member' }).waitFor();
  },
  'expenses-desktop': async (page) => {
    await page.goto('/expenses');
    await page.getByRole('link', { name: /^Groceries/ }).click();
    await page.getByRole('heading', { level: 1, name: 'Groceries' }).waitFor();
  },
  'edit-expense-desktop': async (page) => {
    await REACH['expenses-desktop']!(page);
    await page.getByRole('link', { name: 'Edit expense' }).click();
    await page.getByRole('button', { name: 'Save changes' }).waitFor();
  },
  'more-members-desktop': async (page) => {
    // Board DesktopMoreMembers: More's pages open beside the More list. Accounts on, as on board
    // More, so the list ends with Your account.
    const undo = await serverSays(page, { accounts: true });
    await page.goto('/more');
    await page.getByRole('link', { name: 'Members' }).click();
    await page.getByRole('heading', { level: 1, name: 'Members' }).waitFor();
    return undo;
  },
  'more-account-desktop': async (page) => {
    const undo = await serverSays(page, { accounts: true });
    await page.goto('/more');
    await page.getByRole('link', { name: /^Your account/ }).click();
    await page.getByRole('heading', { level: 1, name: 'Your account' }).waitFor();
    return undo;
  },
  // More's sheets open as pages beside the More list on a wide window (boards DesktopMore*).
  'more-who-desktop': async (page) => {
    await page.goto('/more/members');
    await page.getByRole('button', { name: 'Change who you are' }).click();
    await page.getByRole('heading', { level: 1, name: 'Who are you?' }).waitFor();
  },
  'more-pin-desktop': async (page) => {
    await page.goto('/more');
    await page.getByRole('link', { name: 'Group PIN' }).click();
    await page.getByRole('heading', { level: 1, name: 'Group PIN' }).waitFor();
  },
  'more-link-desktop': async (page) => {
    await page.goto('/more');
    await page.getByRole('link', { name: 'Group link' }).click();
    await page.getByRole('heading', { level: 1, name: 'Group link' }).waitFor();
  },
  'more-notifications-desktop': async (page) => {
    await page.goto('/more');
    return openNotifications(page, 'link');
  },
  'more-leave-desktop': async (page) => {
    await page.goto('/more');
    await page.getByRole('link', { name: /^Leave group on this device/ }).click();
    await page
      .getByRole('heading', { level: 1, name: 'Leave the group on this device?' })
      .waitFor();
  },
  'more-delete-desktop': async (page) => {
    await page.goto('/more');
    await page.getByRole('link', { name: /^Delete group/ }).click();
    await page
      .getByRole('heading', { level: 1, name: 'Delete this group for everyone?' })
      .waitFor();
  },
  more: async (page) => {
    // Board More is drawn for a server with accounts on (D52); the screens after it are not.
    const undo = await serverSays(page, { accounts: true });
    await page.goto('/group');
    await tab(page, 'More');
    return undo;
  },
  'member-payment-pick': async (page) => {
    await tab(page, 'More');
    await page.getByRole('link', { name: 'Members' }).click();
    await page.getByRole('button', { name: 'Manage Ana' }).click();
    await page.getByRole('button', { name: 'Add a payment detail' }).click();
  },
  'member-payment-value': async (page) => {
    await REACH['member-payment-pick']!(page);
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Monzo.me name' }).click();
    await sheet.getByLabel('Monzo.me name', { exact: true }).fill('ana-lee');
    await sheet.getByLabel('Called').fill('Food shop');
    await sheet.getByRole('button', { name: /^Use for/ }).click();
    await page.getByRole('option', { name: 'Food', exact: true }).click();
    await sheet.getByLabel('Monzo.me name', { exact: true }).focus();
  },
  'member-payment-uk-bank': async (page) => {
    await REACH['member-payment-pick']!(page);
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'UK bank account' }).click();
    await sheet.getByLabel('Called').fill('Bills');
    await pasteInto(
      sheet.getByLabel('Sort code'),
      'Here are my account details:\nAna Lee\nSort code: 00-00-00\nAccount number: 11223344',
    );
    await sheet.getByRole('button', { name: /^Use for/ }).click();
    await page.getByRole('option', { name: 'Utilities', exact: true }).click();
    await sheet.getByLabel('Called').focus();
  },
  // After pay, which saved the second phone's payment details.
  'member-payments-many': async (page) => {
    await moreLink(page, 'Members');
    await page.getByRole('button', { name: `Manage ${FIXTURE.group.secondPhone}` }).click();
    await page.getByRole('heading', { name: 'Payment details' }).scrollIntoViewIfNeeded();
  },
  'create-group': async (page) => {
    await page.goto('/new');
  },
  'member-detail': async (page) => {
    await tab(page, 'More');
    await page.getByRole('link', { name: 'Members' }).click();
    await page.getByRole('button', { name: 'Manage Ben' }).click();
  },
  'member-account': async (page) => {
    // Board MemberAccount: a server with accounts on, where you (Ana) are linked and the admin,
    // and Ben is not linked yet. The e2e server has accounts off, so the group's answer says so.
    await tab(page, 'Balances');
    const row = page.getByRole('link', { name: new RegExp(`^${FIXTURE.group.you} \\(you\\)`) });
    const you = (await row.first().getAttribute('href'))?.split('/').pop() ?? '';
    const undoServer = await serverSays(page, { accounts: true });
    const groupUrl = '**/v1/groups/*';
    await page.route(groupUrl, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      const group = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        response,
        json: {
          ...group,
          member_links: [{ member_id: you, linked_on: '2026-11-02' }],
          acting_member_id: you,
          admins: [you],
        },
      });
    });
    await page.goto('/more/members');
    await page.getByRole('button', { name: 'Manage Ben' }).click();
    await page.getByRole('heading', { name: 'Account' }).waitFor();
    return async () => {
      await page.unroute(groupUrl);
      await undoServer();
    };
  },
  categories: async (page) => {
    await openCategories(page);
  },
  'category-detail': async (page) => {
    await openCategories(page);
    await page.getByRole('link', { name: /^Transport/ }).click();
  },
  'category-budget': async (page) => {
    await openCategories(page);
    await page.getByRole('link', { name: /^Transport/ }).click();
    await page.getByRole('button', { name: /^Monthly budget/ }).click();
  },
  'categories-group-budget': async (page) => {
    await openCategories(page);
    await page.getByRole('button', { name: /^Whole group/ }).click();
  },
  'category-new': async (page) => {
    await openCategories(page);
    await page.getByRole('link', { name: 'New category' }).click();
  },
  'expense-detail-photos': expenseWithPhotos,
  'expense-photos': async (page) => {
    await expenseWithPhotos(page);
    await page.getByRole('button', { name: 'Open photo 1 of 2' }).click();
    await page
      .getByRole('dialog', { name: 'Photos' })
      .getByRole('img', { name: 'Photo of the receipt or expense' })
      .waitFor();
  },
  'expense-detail': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('heading', { level: 1, name: 'Groceries' }).waitFor();
  },
  'edit-expense': async (page) => {
    await openEdit(page, 'Groceries');
  },
  'edit-expense-fix-errors': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('link', { name: 'Edit expense' }).click();
    await page.getByLabel('Description').fill('');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByRole('heading', { name: 'Edit expense' }).click();
  },
  'expense-detail-delete': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('button', { name: 'Delete expense' }).click();
    await page.getByRole('alertdialog', { name: 'Delete this expense?' }).waitFor();
    // The click scrolled the page to the button.
    await page.evaluate(() => window.scrollTo(0, 0));
  },
  'add-expense-payer-invalid': async (page) => {
    await newExpense(page, '38.00', 'Cocktails in Bairro Alto');
    await page.getByRole('button', { name: 'Add Ben as a payer' }).click();
    // A typing slip the field cannot read: pennies have two digits ("30-0" would be a sum).
    await page.getByLabel('Ana: amount paid').fill('3.005');
    await page.getByLabel('Ben: amount paid').fill('8.00');
    await page.getByLabel('Ana: amount paid').blur();
  },
  'edit-expense-delete': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('link', { name: 'Edit expense' }).click();
    await page.getByRole('button', { name: 'Delete expense' }).click();
    await page.getByRole('alertdialog', { name: 'Delete this expense?' }).waitFor();
  },
  'category-edit': async (page) => {
    // Surf, inside Entertainment (picked in the category sheet), with the waves icon: board CategoryEdit.
    await openCategories(page);
    await page.getByRole('link', { name: 'New category' }).click();
    await page.getByRole('button', { name: /^Choose a category/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Entertainment' }).click();
    await page.getByLabel('Sub-category', { exact: true }).fill('Surf');
    await page.getByRole('radio', { name: 'waves' }).click();
    await page.getByRole('button', { name: 'Create sub-category' }).click();
    await page.getByRole('link', { name: /^Surf/ }).click();
    await expect(page.getByRole('button', { name: 'Delete Surf' })).toBeVisible();
  },
  'category-detail-yours': async (page) => {
    // Day trips, with a sub-category Museums: board CategoryDetailYours.
    await openCategories(page);
    await page.getByRole('link', { name: 'New category' }).click();
    await page.getByRole('button', { name: /^Choose a category/ }).click();
    await page.getByRole('button', { name: 'Add new category' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Day trips');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await page.getByRole('button', { name: 'Create category' }).click();
    await page.getByRole('link', { name: /^Day trips/ }).click();
    await page.getByRole('link', { name: 'Add a sub-category to Day trips' }).click();
    await page.getByLabel('Sub-category', { exact: true }).fill('Museums');
    await page.getByRole('button', { name: 'Create sub-category' }).click();
    await expect(page.getByRole('link', { name: /^Museums/ })).toBeVisible();
  },
  'categories-limit': async (page) => {
    // Sub-categories of one built-in category, added on its page until the group is at its limit
    // of categories of its own (the heading then counts them: "Your categories · 30 of 30").
    const { parent, names } = FIXTURE.categoryNames;
    await openCategories(page);
    const full = page.getByRole('heading', { name: /^Your categories · (\d+) of \1$/ });
    // The count, read once the heading is drawn: a check before then would add one too many.
    const heading = page.getByRole('heading', { name: /^Your categories( · \d+ of \d+)?$/ });
    for (const name of names) {
      await heading.waitFor();
      if ((await full.count()) > 0) break;
      await page.getByRole('link', { name: new RegExp(`^${parent}`) }).click();
      await page.getByRole('link', { name: `Add a sub-category to ${parent}` }).click();
      await page.getByLabel('Sub-category', { exact: true }).fill(name);
      await page.getByRole('button', { name: 'Create sub-category' }).click();
      await page.getByText(`The category ${name} was added.`).waitFor();
      await openCategories(page);
    }
    await expect(full, 'the fixture names enough categories to reach the limit').toBeVisible();
    // The new categories still go to the server, and the header shows "N waiting" until they
    // have: wait for that, or the picture depends on how fast the server answers.
    await expect(pill(page)).toHaveText('Synced');
  },
  'categories-deleted': async (page) => {
    await openCategories(page);
    await page.getByRole('link', { name: /^Surf/ }).click();
    await page.getByRole('button', { name: 'Delete Surf' }).click();
    await page.getByRole('button', { name: 'Delete category' }).click();
    await page.getByRole('heading', { name: 'Deleted · 1' }).scrollIntoViewIfNeeded();
  },
  'edit-expense-payers-many': async (page) => {
    await openEdit(page, 'Groceries');
    await page.getByRole('button', { name: /^All \d+ members…$/ }).waitFor();
  },
  'edit-expense-payers-sheet': async (page) => {
    await openEdit(page, 'Groceries');
    await page.getByRole('button', { name: /^All \d+ members…$/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Add a payer' });
    await sheet.getByRole('checkbox').nth(0).check();
    await sheet.getByRole('checkbox').nth(1).check();
  },
  'edit-expense-payer-left': async (page) => {
    // Dan (in for 30 days) pays for a taxi 5 days ago, then his last day becomes 10 days ago.
    await tab(page, 'Expenses');
    await page
      .getByRole('link', { name: /^Add (the first )?expense$/ })
      .first()
      .click();
    await page.getByLabel('Amount', { exact: true }).fill('20.00');
    await page.getByLabel('Description').fill('Taxi');
    await pickFormDate(page, daysAgo(5));
    await chooseOption(page.getByLabel('Paid by', { exact: true }), 'Dan');
    // Only Dan is in the group on that day (board: Split · 1 person).
    await page.getByRole('button', { name: 'Add Dan to the split' }).click();
    await page.getByRole('button', { name: 'Save expense' }).click();
    await expenseRow(page, 'Taxi').waitFor();
    await tab(page, 'More');
    await page.getByRole('link', { name: 'Members' }).click();
    await page.getByRole('button', { name: 'Manage Dan' }).click();
    await pickFormDate(page, daysAgo(10), 'Last day');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('button', { name: 'Save change' }).click();
    await page.getByText('The active days of Dan were saved.').waitFor();
    await openEdit(page, 'Taxi');
  },
};

/** Edit expense of one expense, from the Expenses tab and its detail. */
async function openEdit(page: Page, title: string): Promise<void> {
  await openExpense(page, title);
  await page.getByRole('link', { name: 'Edit expense' }).click();
  await page.getByRole('button', { name: 'Save changes' }).waitFor();
}

/** `YYYY-MM-DD` of `n` days before the boards' day. */
const daysAgo = (n: number): string => fixtureDaysAgo(FIXTURE, n);

/**
 * Screens that need a bigger group (six members, so "All N members…" shows) or a member who
 * left: reached last, in this order, so the earlier boards keep the three-member group.
 */
const LATE = [
  'edit-expense-payers-many',
  'edit-expense-payers-sheet',
  'edit-expense-payer-left',
  'scan-who-big',
  'scan-who-big-sheet',
  'scan-who-preset',
  // Adds an expense offline; it syncs once the picture is taken.
  'expenses-waiting',
  // Adds sub-categories until the group is at its limit of categories of its own.
  'categories-limit',
  // Deletes the fixture's expense: last of all.
  'deleted-item',
  // The same delete as the newest change of a wide window's Activity.
  'activity-desktop-deleted',
];

/**
 * Offline once the service worker has every file. Not `goOffline`: its wait for the app's
 * screens-preloaded performance mark never ends here, because the frozen clock fakes
 * `performance` and keeps no marks. The worker is ready only after it has stored the whole app.
 */
async function offline(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.context().setOffline(true);
}

/** The fixture's later members, from More › Members. */
async function growGroup(page: Page): Promise<void> {
  await tab(page, 'More');
  await page.getByRole('link', { name: 'Members' }).click();
  for (const { name, movedInDaysAgo } of FIXTURE.laterMembers) {
    await page.getByRole('button', { name: 'Add a member' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    // One moved in earlier, so a payer-left state can sit in the past.
    if (movedInDaysAgo !== undefined)
      await page.getByLabel('Join date').fill(daysAgo(movedInDaysAgo));
    await page.getByRole('button', { name: 'Add member' }).click();
    await page.getByText(`${name} was added.`).waitFor();
  }
}

/** Screens reached on a phone that has opened the group link but not picked a name. */
const FRESH_PHONE: Record<string, Reach> = {
  'who-are-you': async (page) => {
    await page.goto(groupLink);
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
  'who-are-you-add-me': async (page) => {
    await page.getByRole('button', { name: 'I am not listed. Add me to the group' }).click();
    await page.getByLabel('Your name').fill(FIXTURE.newcomer);
  },
  'who-are-you-name-taken': async (page) => {
    // A name in the group: the error shows as it is typed, and Add me turns off.
    if ((await page.getByLabel('Your name').count()) === 0) {
      await page.getByRole('button', { name: 'I am not listed. Add me to the group' }).click();
    }
    await page.getByLabel('Your name').fill(FIXTURE.group.others[0] ?? '');
    await page.getByText(/^There is already /).waitFor();
  },
  'landing-returning-noname': async (page) => {
    await page.goto('/');
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
};

/** Screens of a device that has no group at all: the first visit, then a restore. */
const NO_GROUP: Record<string, Reach> = {
  // The Landing boards are drawn for a server that offers the demo group: "Try the demo" shows.
  landing: async (page) => {
    const undo = await serverSays(page, { demo: true });
    await page.goto('/');
    await page.getByText('Try the demo').waitFor();
    return undo;
  },
  'landing-closed': async (page) => {
    const undo = await serverSays(page, { demo: true, group_creation: 'operator' });
    await page.goto('/');
    await page.getByText('Try the demo').waitFor();
    return undo;
  },
  'group-deleted': async (page) => {
    await page.goto('/deleted');
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
  restore: async (page) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Restore a backup' }).click();
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
  'restore-preview': async (page) => {
    await page.getByLabel('File', { exact: true }).setInputFiles({
      name: fullCopy.name,
      mimeType: 'application/json',
      buffer: Buffer.from(fullCopy.text, 'utf8'),
    });
    await page.getByRole('heading', { name: 'In the file' }).waitFor();
  },
  // Board OpenLink draws the wait and, under "If it fails", both failures. The app shows one of
  // them at a time: this is the wait, held while the server's answer is kept back.
  'open-link': async (page) => {
    const groupUrl = '**/v1/groups/*';
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(groupUrl, async (route) => {
      await held;
      // The app may have given up on the request meanwhile.
      await route.continue().catch(() => undefined);
    });
    await page.goto(groupLink);
    await page.getByText('Opening the group').waitFor();
    return async () => {
      release();
      await page.unroute(groupUrl);
    };
  },
};

/** A phone whose group has only its own member (the fixture's `aloneGroup`). */
const ALONE: Record<string, Reach> = {
  'expenses-empty': async (page) => {
    await tab(page, 'Expenses');
  },
  'summary-empty': async (page) => {
    await tab(page, 'Summary');
  },
  'members-alone': async (page) => {
    await moreLink(page, 'Members');
  },
  'item-names': async (page) => {
    await moreLink(page, 'Item names');
    for (const [printed, name] of FIXTURE.itemNames) {
      await page.getByRole('button', { name: 'Add a name' }).click();
      await page.getByLabel('Receipt name').fill(printed);
      await page.getByLabel('Readable name').fill(name);
      await page.getByRole('button', { name: 'Save name' }).click();
      await page.getByRole('link', { name: `Edit ${name}, ${printed}` }).waitFor();
    }
    // The list as it opens, without the note of the last save.
    await moreLink(page, 'Item names');
  },
  'item-name-editor': async (page) => {
    await page.getByRole('link', { name: /^Edit Paper towels/ }).click();
    await page.getByLabel('Receipt name').waitFor();
  },
};

/** A phone in the fixture's `severalGroups`: the start page adds them up. */
const SEVERAL_GROUPS: Record<string, Reach> = {
  'landing-returning-total': async (page) => {
    await page.goto('/');
    await page.getByRole('heading', { level: 1, name: 'Your groups' }).waitFor();
  },
  'landing-returning-total-desktop': async (page) => {
    await page.setViewportSize(DESKTOP);
    return async () => {
      await page.setViewportSize(PHONE);
    };
  },
};

/** "19 Oct" as the bill editor shows a date of this year, for the step labels. */
function shortDay(day: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`));
}

/** Types one bill of the fixture's `billsGroup` on the bill editor and saves it. */
async function addBill(page: Page, bill: DesignBill): Promise<void> {
  await moreLink(page, 'Recurring bills');
  await page.getByRole('button', { name: 'New recurring bill' }).click();
  await page.getByRole('button', { name: 'Save recurring bill' }).waitFor();
  await page.getByLabel('Amount', { exact: true }).fill(bill.amount);
  await page.getByLabel('Description').fill(bill.title);
  // A new bill splits among nobody until people are added.
  await page.getByRole('button', { name: 'Add everyone to the split' }).click();
  await pickFormDate(page, bill.first, 'First date');
  if (bill.steps !== undefined) {
    await page.getByRole('tab', { name: 'Steps' }).click();
    for (const step of bill.steps) {
      // Steps opens with a step from today (else the add row makes one); its date button moves
      // it to the step's own date.
      const today = page.getByRole('button', {
        name: `From ${shortDay(FIXTURE.clock.slice(0, 10))}`,
        exact: true,
      });
      if ((await today.count()) === 0) {
        await page.getByRole('button', { name: 'Change the amount from a date' }).click();
      }
      await today.click();
      await pickInSheet(page, 'Step starts', step.from);
      await page.getByLabel(`Amount from ${shortDay(step.from)}`).fill(step.amount);
    }
  }
  if (bill.varies === true) await page.getByRole('tab', { name: 'Varies' }).click();
  await page.getByRole('button', { name: 'Save recurring bill' }).click();
  await page.getByText(`The recurring bill ${bill.title} was saved.`).waitFor();
}

/**
 * Puts in the real bill on one run of a varying bill: its detail, the notice's button (Check the
 * bill), "Type it in instead", Save changes.
 */
async function putRealBill(page: Page, title: string, day: string, amount: string): Promise<void> {
  await tab(page, 'Expenses');
  await page
    .getByRole('link', { name: new RegExp(`^${title}, .*, ${shortDay(day)}(,|$)`) })
    .click();
  await page.getByRole('link', { name: 'Put in the real bill' }).click();
  await page.getByRole('link', { name: 'Type it in instead' }).click();
  await page.getByLabel('Amount', { exact: true }).fill(amount);
  await page.getByRole('button', { name: 'Save changes' }).click();
  // The edit goes back to the run's detail, now without the estimate notice.
  await page.getByRole('link', { name: 'Edit expense' }).waitFor();
  await expect(page.getByRole('link', { name: 'Put in the real bill' })).toHaveCount(0);
}

/**
 * The phone of the fixture's `billsGroup`: the group is made at `since`, the bills are typed in
 * at the fixture's clock, the worker posts the runs due at `firstTick`, the real Energy bills go
 * on those runs, and a second tick at the fixture's clock posts the rest.
 */
async function startBills(
  device: Device,
  watch: Parameters<typeof createGroup>[2],
  tick: (now: string, groupId: string) => Promise<unknown>,
): Promise<void> {
  const { name, you, others, since, firstTick, bills } = FIXTURE.billsGroup;
  const clock = device.page.context().clock;
  await clock.setFixedTime(`${since}T12:00:00Z`);
  const link = await createGroup(device, { group: name, you, others }, watch);
  await clock.setFixedTime(FIXTURE.clock);
  const page = device.page;
  await page.goto('/group');
  for (const bill of bills) await addBill(page, bill);
  await expect(pill(page)).toHaveText('Synced');
  await tick(`${firstTick}T12:00:00.000Z`, link.groupId);
  await syncByReload(page);
  for (const bill of bills) {
    for (const [day, amount] of Object.entries(bill.realBills ?? {})) {
      await putRealBill(page, bill.title, day, amount);
    }
  }
  await expect(pill(page)).toHaveText('Synced');
  await tick(FIXTURE.clock, link.groupId);
  await syncByReload(page);
}

/** Bill editor of one bill of the fixture's `billsGroup`, from Recurring bills. */
async function openBill(page: Page, title: string): Promise<void> {
  await moreLink(page, 'Recurring bills');
  await page
    .getByRole('link', { name: new RegExp(`^${title}`) })
    .first()
    .click();
  await page.getByRole('button', { name: 'Save recurring bill' }).waitFor();
}

/** Each expense of a list, typed in on Add expense from the Expenses tab. */
async function addExpenses(page: Page, expenses: DesignExpense[]): Promise<void> {
  await tab(page, 'Expenses');
  for (const expense of expenses) await addExpense(page, expense);
}

/**
 * The fixture's `balancesGroup` on a phone of its own, one state after the other: new and empty,
 * you are owed, you are square, everyone is square.
 */
const BALANCES: Record<string, Reach> = {
  'balances-empty': async (page) => {
    await tab(page, 'Balances');
  },
  'balances-owed': async (page) => {
    await addExpenses(page, FIXTURE.balancesGroup.owed);
    await tab(page, 'Balances');
  },
  'member-owes': async (page) => {
    await openMember(page, 'Dan');
    await page.getByRole('button', { name: 'Remind Dan' }).waitFor();
  },
  'member-remind': async (page) => {
    // Dan's phone takes reminders.
    const dan = page.url().split('/').at(-1);
    await page.route('**/push', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), reachable: [dan] } });
    });
    await page.getByRole('button', { name: 'Remind Dan' }).click();
    await page.getByRole('button', { name: 'Send notification' }).waitFor();
    return async () => {
      await page.getByRole('button', { name: 'Close' }).click();
      await page.unroute('**/push');
    };
  },
  'member-remind-share': async (page) => {
    await page.getByRole('button', { name: 'Remind Dan' }).click();
    await page.getByText(/^Dan has not turned on reminders/).waitFor();
    return () => page.getByRole('button', { name: 'Close' }).click();
  },
  'balances-square': async (page) => {
    await addExpenses(page, FIXTURE.balancesGroup.square);
    await tab(page, 'Balances');
  },
  'balances-settled': async (page) => {
    // Each payment between others, picked in Settle up.
    for (const { from, to, amount } of FIXTURE.balancesGroup.settled) {
      await tab(page, 'Balances');
      await page.getByRole('link', { name: 'Settle up' }).click();
      await page.getByRole('button', { name: /^Choose a payment/ }).click();
      await page.getByRole('radio', { name: `${from} → ${to}` }).check();
      await page.getByRole('button', { name: 'Use this payment' }).click();
      await expect(page.getByLabel('Amount to pay')).toHaveValue(amount);
      await page.getByRole('button', { name: 'Mark as paid' }).click();
      await page.getByRole('heading', { level: 1, name: /^Hi, / }).waitFor();
    }
    await expect(pill(page)).toHaveText('Synced');
  },
  'expenses-payments': async (page) => {
    // Every payment, as Balances "All payments" and Settle up "View payments" open it.
    await search(page, 'is:payment');
  },
  payment: async (page) => {
    // A row of Payments on Balances opens the payment.
    await tab(page, 'Balances');
    await page.getByRole('link', { name: /^Dan paid Chloe / }).click();
    await page.getByRole('heading', { level: 1, name: 'Payment' }).waitFor();
  },
  'payment-delete': async (page) => {
    await tab(page, 'Balances');
    await page.getByRole('link', { name: /^Dan paid Chloe / }).click();
    await page.getByRole('button', { name: 'Delete payment' }).click();
    await page.getByRole('alertdialog', { name: 'Delete this payment?' }).waitFor();
  },
  'payment-desktop': async (page) => {
    // A payment in the Expenses list opens beside it on a wide window.
    await page.setViewportSize(DESKTOP);
    await tab(page, 'Expenses');
    await page.getByRole('link', { name: /^Dan paid Chloe / }).click();
    await page.getByRole('link', { name: 'Close' }).waitFor();
    return async () => {
      await page.setViewportSize(PHONE);
    };
  },
};

/** The fixture's `stressGroup`: long names, large amounts, and expenses the server refuses. */
const STRESS: Record<string, Reach> = {
  'balances-long-names': async (page) => {
    await page.route('**/v1/groups/*/events', async (route) => {
      if (route.request().method() === 'POST') return route.fulfill({ status: 503 });
      return route.fallback();
    });
    await addExpenses(page, FIXTURE.stressGroup.expenses);
    await tab(page, 'Balances');
  },
};

/** The fixture's `upcomingGroup`: an expense dated after today, step by step, and a daily bill. */
const UPCOMING: Record<string, Reach> = {
  'add-expense-upcoming': async (page) => {
    const { title, amount, date } = FIXTURE.upcomingGroup.upcoming;
    await newExpense(page, amount, title);
    await pickFormDate(page, date);
    await page.getByText('Counts from this day').waitFor();
  },
  'expenses-upcoming': async (page) => {
    await saveExpense(page, FIXTURE.upcomingGroup.upcoming.title);
    await expect(pill(page)).toHaveText('Synced');
    await tab(page, 'Expenses');
  },
  'expense-detail-upcoming': async (page) => {
    await openExpense(page, FIXTURE.upcomingGroup.upcoming.title);
    await page.getByText(/^Upcoming\. /).waitFor();
  },
  'recurring-editor-daily': async (page) => {
    const { title, amount } = FIXTURE.upcomingGroup.daily;
    await leaveSheet(page);
    await moreLink(page, 'Recurring bills');
    await page.getByRole('button', { name: 'New recurring bill' }).click();
    await page.getByLabel('Amount', { exact: true }).fill(amount);
    await page.getByLabel('Description').fill(title);
    await page.getByRole('tab', { name: 'Day' }).click();
  },
};

/** A phone that opens the link of the fixture's `bigGroup` and searches for a name not in it. */
const BIG_GROUP: Record<string, Reach> = {
  'who-are-you-no-match': async (page) => {
    await page.goto(bigGroupLink);
    const search = page.getByRole('searchbox');
    await search.fill(FIXTURE.bigGroup.search);
    await page.getByText(/^No one called /).waitFor();
    await search.blur();
  },
};

/** Screens of the fixture's `billsGroup`: bills that change amount, and runs that count an estimate. */
const BILLS: Record<string, Reach> = {
  'recurring-bills': async (page) => {
    await moreLink(page, 'Recurring bills');
  },
  'recurring-editor-steps': async (page) => {
    await openBill(page, 'Rent');
  },
  'recurring-editor-varies': async (page) => {
    await openBill(page, 'Energy');
  },
  'recurring-editor-varies-set': async (page) => {
    await openBill(page, 'Energy');
    await page.getByRole('tab', { name: 'Set amount' }).click();
  },
  'expenses-estimate': async (page) => {
    await search(page, '');
    await page.getByRole('searchbox', { name: 'Search expenses' }).blur();
  },
  'expense-detail-estimate': async (page) => {
    await tab(page, 'Expenses');
    await page.getByRole('link', { name: /^Energy, .*, Estimate/ }).click();
    await page.getByRole('link', { name: 'Put in the real bill' }).waitFor();
  },
  // Check the bill: the fixture's energy bill put on the Energy estimate run, then one line fixed.
  'bill-check': async (page) => {
    await BILLS['expense-detail-estimate']!(page);
    await page.getByRole('link', { name: 'Put in the real bill' }).click();
    await page.locator('input[type="file"]').setInputFiles({
      name: FIXTURE.energyBill.file,
      mimeType: 'application/pdf',
      buffer: billPdf,
    });
    await page.getByText(/The lines add up to the bill/).waitFor();
  },
  'bill-check-line': async (page) => {
    await page.getByRole('button', { name: new RegExp(`^${FIXTURE.energyBill.fix.line}`) }).click();
    await page.getByRole('dialog', { name: 'Fix the line' }).waitFor();
  },
  'bill-check-differs': async (page) => {
    const sheet = page.getByRole('dialog', { name: 'Fix the line' });
    await sheet.getByLabel('Amount', { exact: true }).fill(FIXTURE.energyBill.fix.amount);
    await sheet.getByRole('button', { name: 'Done' }).click();
    await page.getByText(/The lines come to /).waitFor();
  },
};

/** The fixture's energy bill as a PDF, drawn once per run (boards BillCheck, ExpensePhotosPdf). */
let billPdf: Buffer = Buffer.alloc(0);

/** The energy bill's pages, in a monospace font: the bill reader reads them from the PDF's text. */
function energyBillHtml(): string {
  const b = FIXTURE.energyBill;
  const row = ([name, amount]: [string, string]) =>
    `<div class="r"><span>${name}</span><span>£${amount}</span></div>`;
  const first = [
    `<h1>${b.supplier}</h1>`,
    `<p class="m">${b.title}</p>`,
    `<p class="m">${b.period}</p>`,
    `<div class="lines">${b.lines.map(row).join('')}</div>`,
    `<div class="r total"><span>Total</span><span>£${b.total}</span></div>`,
    `<p class="h">Payments made</p>`,
    row([`${b.paid.on} Direct Debit`, b.paid.amount]),
    ...b.foot.map((line) => `<p class="f">${line}</p>`),
  ].join('');
  const more = Array.from(
    { length: b.pages - 1 },
    (_, i) =>
      `<section><p class="m">Page ${i + 2} of ${b.pages}</p><p class="f">${b.foot[1]}</p></section>`,
  ).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 0 }
    body { margin: 0; font: 22px/1.5 "DejaVu Sans Mono", monospace; color: #111; }
    section { box-sizing: border-box; height: 1122px; padding: 60px 64px; break-after: page; }
    h1 { margin: 0 0 30px; font-size: 40px; font-weight: 400; }
    .m { margin: 0 0 10px; color: #555; font-size: 26px; }
    .lines { margin: 40px 0 20px; padding-bottom: 20px; border-bottom: 2px solid #888; }
    .r { display: flex; justify-content: space-between; margin: 0 0 22px; font-size: 30px; }
    .total { margin: 24px 0 60px; font-size: 36px; }
    .f { margin: 0 0 12px; color: #777; font-size: 24px; }
    .h { margin: 0 0 16px; font-size: 26px; }
  </style></head><body><section>${first}</section>${more}</body></html>`;
}

/** Draws the energy bill PDF (A4) with the test's own Chromium. */
async function drawBillPdf(browser: Browser): Promise<Buffer> {
  return htmlPdf(browser, energyBillHtml(), { width: '210mm', height: '297mm' });
}

/**
 * Receipts read from photos by the real on-device reader, on a phone of Ana's own (its scan draft
 * is apart from the hand-typed one of the other scan boards). The photos are drawn from the
 * fixture's receipts. The desktop boards show the photo pane with the read lines outlined.
 */
const PHOTO_SCAN: Record<string, Reach> = {
  'scan-scanned': async (page) => {
    await scanPhotos(page, 'phone');
  },
};

/** A receipt of shorthand: one name the app works out, two for the LLM. A group of its own. */
const NAMES_SCAN: Record<string, Reach> = {
  'scan-names': async (page) => {
    await scanPhotos(page, 'names');
  },
  'scan-names-item': async (page) => {
    await page.getByRole('button', { name: /^Change Chicken breast fillet/ }).click();
    await page.getByRole('dialog', { name: 'Item' }).waitFor();
    await picturesReady(page);
  },
  // The receipt saved: its two names that were not worked out wait in the list.
  'item-names-seen': async (page) => {
    await page.keyboard.press('Escape');
    await saveScanned(page, 'Corner shop');
    await expenseRow(page, 'Corner shop').waitFor();
    await expect(pill(page)).toHaveText('Synced');
    await moreLink(page, 'Item names');
    await page.getByRole('button', { name: /^Name 2 items with the LLM/ }).waitFor();
  },
  // The LLM's answer is the fixture's: one name, and one that it does not know.
  'item-names-suggested': async (page) => {
    await page.route('**/scan/names', (route) => {
      const { names } = route.request().postDataJSON() as { names: string[] };
      const known = new Map(FIXTURE.itemNames);
      const given = names.map((name, i) => (i === 0 ? (known.get(name) ?? null) : null));
      return route.fulfill({ json: { names: given } });
    });
    await page.getByRole('button', { name: /^Name 2 items with the LLM/ }).click();
    await page.getByRole('button', { name: 'Save the suggested name' }).waitFor();
  },
};

/**
 * The drawn receipt read on a second phone at the desktop size. Its own device: a phone that
 * already scanned reopens that draft in place of the scan screen.
 */
const DESK_SCAN: Record<string, Reach> = {
  'scan-desk': async (page) => {
    await page.setViewportSize(FIXTURE.viewports.desktop);
    await scanPhotos(page, 'desk');
    // The whole receipt beside the list loads with the first wide view.
    await page.locator('.receipt-pane').waitFor();
    await picturesReady(page);
  },
  'scan-desk-item': async (page) => {
    await page
      .getByRole('button', { name: /^Change Croissant/ })
      .first()
      .click();
    // On a wide window the item opens in the column beside the list, not in a sheet.
    await page.getByRole('region', { name: 'Item', exact: true }).waitFor();
    await picturesReady(page);
  },
  'scan-desk-assign': async (page) => {
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    // Every member's toggle is on the row: Latte to you, the Croissants to you and Ben.
    for (const [item, name] of [
      ['Latte', 'Ana'],
      ['Croissant', 'Ana'],
      ['Croissant', 'Ben'],
    ]) {
      const who = page.getByRole('group', { name: `Who had ${item}` });
      await who.getByRole('button', { name, exact: true }).click();
    }
    await picturesReady(page);
  },
  'scan-desk-form': async (page) => {
    await page.getByRole('button', { name: 'Use these items' }).click();
    // New expense keeps the receipt on the left, and the picture it keeps first under Photos.
    await page.getByRole('heading', { level: 1, name: 'New expense' }).waitFor();
    await page.locator('.receipt-pane').waitFor();
    await picturesReady(page);
  },
};

/**
 * The board ScanItemsList is drawn with the server scan on: its Receipt card offers "Compare with
 * the LLM". The scan state of the harness is shared by parallel specs (only the scan project may
 * turn it on), so this phone alone is told the server scans; nothing is sent to it here.
 */
async function serverScans(device: Device): Promise<void> {
  await device.context.route('**/v1/scan/status', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        max_image_bytes: 3_000_000,
        max_image_side: 2000,
        scans_per_group_per_day: 20,
        max_photos: 4,
      },
    }),
  );
}

/** A new expense, Scan receipt, and the fixture receipt's photos read on the device. */
async function scanPhotos(page: Page, receipt: 'phone' | 'desk' | 'names'): Promise<void> {
  await newExpense(page);
  await scanFromForm(page);
  // The PNGs the scan boards show (docs/design/receipts, drawn by `pnpm design:receipts`).
  const files = receiptPictures(receipt, FIXTURE.receipts[receipt].photos.length);
  await page.getByTestId('scan-file-input').setInputFiles(files);
  // The real reader takes about 4 s for two photos here; the rest is room for a slow CI box.
  await expect(page.getByRole('heading', { level: 1, name: 'Scanned receipt' })).toBeVisible({
    timeout: 60_000,
  });
  await picturesReady(page);
}

/**
 * Every picture on the page drawn: <img> loaded, and each SVG <image> of the receipt pane decoded.
 * On a slow box the shot was taken while some were still blank (scores moved by 3 points).
 */
async function picturesReady(page: Page): Promise<void> {
  await page.waitForFunction(async () => {
    const imgs = [...document.images];
    if (imgs.some((i) => !i.complete || i.naturalWidth === 0)) return false;
    const hrefs = [...document.querySelectorAll('image')].map((i) => i.getAttribute('href') ?? '');
    if (hrefs.some((h) => h === '')) return false;
    await Promise.all([
      ...imgs.map((i) => i.decode()),
      ...hrefs.map((h) => Object.assign(new Image(), { src: h }).decode()),
    ]);
    return true;
  });
  // Two frames: what was decoded is painted.
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

/** A new phone opening the link while the group has a PIN (set and removed by the run). */
const PIN_PHONE: Record<string, Reach> = {
  unlock: async (page) => {
    await page.goto(groupLink);
    await page.getByRole('heading', { level: 1 }).waitFor();
  },
};

/** Sets the PIN on the group's first phone; returns the step that removes it again. */
async function setPin(page: Page): Promise<() => Promise<void>> {
  await openSettings(page);
  await page.getByRole('button', { name: /^Group PIN/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Group PIN' });
  await sheet.getByLabel('New PIN').fill(PIN);
  await sheet.getByLabel('Type it again').fill(PIN);
  await sheet.getByRole('button', { name: 'Set PIN' }).click();
  await sheet.getByRole('heading', { name: 'Change PIN' }).waitFor();
  await sheet.getByRole('button', { name: 'Close' }).click();
  return async () => {
    await page.getByRole('button', { name: /^Group PIN/ }).click();
    await sheet.getByRole('button', { name: 'Remove PIN' }).click();
    await sheet.getByLabel('Current PIN').fill(PIN);
    await sheet.getByRole('button', { name: 'Remove PIN' }).first().click();
    await sheet.getByRole('heading', { name: 'Set a PIN' }).waitFor();
    await sheet.getByRole('button', { name: 'Close' }).click();
  };
}

/** The group link of the run, and its full copy (JSON), for the phones made later. */
let groupLink = '';
/** The link of the fixture's `bigGroup`, made on a phone of its own. */
let bigGroupLink = '';
let fullCopy = { name: '', text: '' };
/** The group's backup ZIP with photos, taken once the Groceries photos are sent. */
let photosZip = { name: '', bytes: Buffer.alloc(0) as Buffer };

/** The screens this test has reached so far (each part of spec 49 is a test of its own). */
const reached = new Set<string>();

/**
 * The Groceries photos for the backup: the photo screens of this test put them there already, and
 * a test that did not reach them (another part, or a run of only some screens) puts them there now.
 */
async function photosOnGroceries(page: Page): Promise<void> {
  if (!reached.has('expense-detail-photos') && !reached.has('expense-photos'))
    await expenseWithPhotos(page);
}

/** Downloads the group's backup ZIP with its photos (Group data). */
async function downloadPhotosZip(page: Page): Promise<{ name: string; bytes: Buffer }> {
  await moreLink(page, 'Group data');
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download with photos' }).click(),
  ]);
  return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
}

/** A UUIDv7 that keeps the time part of `id` and takes its random part from `seed`. */
function sameTimeId(id: string, seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex');
  return `${id.slice(0, 19)}${(0x8 | (parseInt(hex[0] ?? '0', 16) & 0x3)).toString(16)}${hex.slice(1, 4)}-${hex.slice(4, 16)}`;
}

/**
 * The backup ZIP with the second Groceries photo swapped for the fixture's energy bill PDF: the app
 * adds photos only, and a PDF on an expense comes from a restore (boards ExpenseDetailFiles,
 * ExpensePhotosPdf). The bill's event is the second photo's with the PDF's own ID, size and hash.
 */
function zipWithBill(zip: Buffer, pdf: Buffer): Buffer {
  const entries = unzipSync(new Uint8Array(zip));
  const json = JSON.parse(strFromU8(entries['balance.json'] as Uint8Array)) as {
    events: { id: string; type: string; entity_id: string; payload: Record<string, unknown> }[];
  };
  const photos = json.events.filter((e) => e.type === 'attachment.added');
  const second = photos[1];
  if (second === undefined) throw new Error('The backup has fewer than two photos');
  const old = Object.keys(entries).find((name) => name.startsWith(`files/${second.entity_id}.`));
  if (old !== undefined) delete entries[old];
  const entity = sameTimeId(second.entity_id, 'bill-entity');
  const bill = {
    ...second,
    id: sameTimeId(second.id, 'bill-event'),
    entity_id: entity,
    payload: {
      ...second.payload,
      mime: 'application/pdf',
      bytes: pdf.length,
      width: 595,
      height: 842,
      sha256: createHash('sha256').update(pdf).digest('hex'),
    },
  };
  json.events = json.events.map((e) => (e === second ? bill : e));
  entries['balance.json'] = strToU8(JSON.stringify(json, null, 2));
  entries[`files/${entity}.pdf`] = new Uint8Array(pdf);
  return Buffer.from(zipSync(entries));
}

/**
 * Assign items of a saved receipt (boards Scan, ScanShares), on a phone of its own: the fixture's
 * open receipt is saved with every item on Ana, then cleared and given out to each member.
 */
const OPEN_RECEIPT: Record<string, Reach> = {
  'assign-items': async (page) => {
    const r = FIXTURE.openReceipt;
    await enterReceiptByHand(page, r.title, r.paidBy, r.lines);
    await openSplitOf(page);
    await chooseItemsFor(page, FIXTURE.group.you);
    for (const { name } of r.lines) await receiptLine(page, name).click();
    await page.getByRole('button', { name: 'Use these items' }).click();
    await page.getByRole('button', { name: /^Save (expense|changes)$/ }).click();
    await openTab(page, 'Expenses');
    await expenseRow(page, r.title).click();
    await page.getByRole('link', { name: 'Assign items' }).click();
    await page.getByRole('heading', { level: 1, name: 'Assign items' }).waitFor();
    await page.getByRole('button', { name: 'Clear my items' }).click();
    for (const [member, items] of Object.entries(r.items)) {
      await chooseItemsFor(page, member);
      for (const item of items) await receiptLine(page, item).click();
    }
    await chooseItemsFor(page, FIXTURE.group.you);
    await expect(page.getByText('2 items left. Not in balances yet.')).toBeVisible();
    await expect(pill(page)).toHaveText('Synced');
    await page.evaluate(() => window.scrollTo(0, 0));
  },
  'assign-items-shares': async (page) => {
    const { shared } = FIXTURE.openReceipt;
    const you = FIXTURE.group.you;
    await page.getByRole('button', { name: `Change ${shared}` }).click();
    await page.getByRole('button', { name: `One more for ${you}` }).click();
    await expect(pill(page)).toHaveText('Synced');
    await page.evaluate(() => window.scrollTo(0, 0));
  },
};

/** A group of its own whose two phones talked about Groceries (`startComments`). */
const COMMENTS: Record<string, Reach> = {
  'expense-detail-comments': async (page) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('textbox', { name: 'Add a comment' }).waitFor();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  },
  'expenses-comments': async (page) => {
    await tab(page, 'Expenses');
  },
  'activity-comments': async (page) => {
    await tab(page, 'Activity');
  },
};

/** The fixture's Groceries and its comments, one from each phone. `other` belongs to Ben. */
async function startComments(device: Device, other: Device, watch: Watch): Promise<void> {
  const { secondPhone: them, you } = FIXTURE.group;
  const link = await createGroup(
    device,
    { group: FIXTURE.group.name, you, others: FIXTURE.group.others },
    watch,
  );
  await openTab(device.page, 'Expenses');
  for (const expense of FIXTURE.expenses) await addExpense(device.page, expense);
  await expect(pill(device.page)).toHaveText('Synced');
  await joinAs(other, link, them);
  const say = async (page: Page, text: string) => {
    await openExpense(page, 'Groceries');
    await page.getByRole('textbox', { name: 'Add a comment' }).fill(text);
    await page.getByRole('button', { name: 'Send' }).click();
    await page.getByText(text).waitFor();
    await leaveSheet(page);
    await expect(pill(page)).toHaveText('Synced');
  };
  await say(other.page, FIXTURE.comments[them] ?? '');
  await syncByReload(device.page);
  await say(device.page, FIXTURE.comments[you] ?? '');
}

/** A phone that restored the backup with the bill PDF, as Ana. */
const RESTORED: Record<string, Reach> = {
  'expense-detail-files': async (page) => {
    await openExpense(page, 'Groceries');
    const pdf = page.getByRole('button', { name: 'Open PDF 2 of 2' }).locator('img');
    await expect
      .poll(() => pdf.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
      .toBe(true);
  },
  'expense-photos-pdf': async (page) => {
    await page.getByRole('button', { name: 'Open PDF 2 of 2' }).click();
    await page.getByRole('dialog', { name: 'Photos' }).getByText('Page 1 of 3').waitFor();
  },
  'expense-photos-desktop': async (page) => {
    // On a wide window the Photos sheet is a large panel. The phone's sheet closes first (a
    // resize closes it too, but not at a fixed time), then the PDF opens again at desktop size.
    const sheet = page.getByRole('dialog', { name: 'Photos' });
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    await page.setViewportSize(DESKTOP);
    await page.getByRole('button', { name: 'Open PDF 2 of 2' }).click();
    await sheet.getByText('Page 1 of 3').waitFor();
    await sheet.getByRole('img', { name: 'PDF, page 1 of 3' }).waitFor();
    return async () => {
      await page.setViewportSize(PHONE);
    };
  },
};

/**
 * Restore a backup into a group of its own phone (Group data › Restore a backup): the fixture
 * group with one expense of its own, then `fullCopy` replaces its data, step by step.
 */
const RESTORE_INTO: Record<string, Reach> = {
  // The picker shows only without a handed file (a reload) or after a refused file.
  'restore-into': async (page) => {
    await page.goto('/more/restore');
    await page.getByRole('heading', { level: 1, name: 'Restore a backup' }).waitFor();
  },
  // Group data › Restore a backup opens the file picker; the file goes straight to step 1.
  'restore-into-members': async (page) => {
    await moreLink(page, 'Group data');
    await page.getByLabel('Restore a backup', { exact: true }).setInputFiles({
      name: fullCopy.name,
      mimeType: 'application/json',
      buffer: Buffer.from(fullCopy.text, 'utf8'),
    });
    await page.getByText('Step 1 of 2 · Balance backup').waitFor();
    await page.getByRole('heading', { name: 'Match the members' }).waitFor();
  },
  'restore-into-check': async (page) => {
    await page.getByRole('button', { name: 'Next' }).click();
    await page.getByText('Step 2 of 2 · Balance backup').waitFor();
  },
  'restore-into-confirm': async (page) => {
    await page.getByRole('button', { name: /^Replace .+’s data$/ }).click();
    await page.getByRole('alertdialog').waitFor();
  },
  'restore-into-done': async (page) => {
    await page.getByRole('button', { name: 'Replace for everyone' }).click();
    await page.getByRole('heading', { name: 'Backup restored' }).waitFor();
  },
};

/** The fixture group on this phone, with one expense of its own for the restore to replace. */
async function groupToRestoreInto(
  device: Device,
  watch: Parameters<typeof createGroup>[2],
): Promise<void> {
  const { name, you, others } = FIXTURE.group;
  await createGroup(device, { group: name, you, others }, watch);
  await openTab(device.page, 'Expenses');
  await addExpense(device.page, FIXTURE.expenses[0]!);
}

/** Restores `photosZip`, with the bill in place of a photo, into a new group on this phone. */
async function restoreWithBill(device: Device): Promise<void> {
  const page = device.page;
  await page.goto('/');
  await page.getByRole('link', { name: 'Restore a backup' }).click();
  await page.getByLabel('File', { exact: true }).setInputFiles({
    name: photosZip.name,
    mimeType: 'application/zip',
    buffer: zipWithBill(photosZip.bytes, billPdf),
  });
  await page.getByRole('button', { name: 'Make a new group' }).click();
  await page.getByRole('heading', { name: 'Group created' }).waitFor();
  await page.getByRole('button', { name: 'Continue to group' }).click();
  await page
    .getByRole('button', { name: new RegExp(`^${FIXTURE.group.you}, member since`) })
    .click();
  await page.getByRole('heading', { level: 1, name: /^Hi, / }).waitFor();
}

/**
 * The e2e server runs with the demo group and accounts off, and lets anyone make a group. A board
 * drawn for another setting gets the server's instance answer with that setting changed. The app
 * reads the answer once per load, so the step it returns puts the real answer back and reloads.
 */
async function serverSays(
  page: Page,
  settings: {
    demo?: boolean;
    accounts?: boolean;
    group_creation?: 'operator';
    sso?: { name: string; only: boolean };
  },
): Promise<() => Promise<void>> {
  const url = '**/v1/instance';
  await page.route(url, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...settings } });
  });
  return async () => {
    await page.unroute(url);
    await page.reload();
    await page.getByRole('heading', { level: 1 }).first().waitFor();
  };
}

/** The account an answered `/v1/accounts/...` route returns: two passkeys. */
const ACCOUNT = {
  account_id: '6f1c1a54-8f2e-4c55-9f43-0b6a5c1d2e3f',
  created_on: '2026-11-02',
  passkeys: [
    { id: 1, label: 'iPhone', created_on: '2026-11-02', last_used_on: '2026-12-14' },
    { id: 2, label: 'Laptop', created_on: '2026-11-20', last_used_on: '2026-12-10' },
  ],
  sessions: 2,
  sso: null,
  recovery: true,
  link_only: false,
};

/**
 * The /account boards (D52), in this order on a device of their own. The e2e server runs with
 * accounts off, so this device answers the account routes itself: no passkey is needed.
 */
async function answerAccountRoutes(page: Page): Promise<void> {
  await serverSays(page, { accounts: true });
  await page.route('**/v1/accounts/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/device-code/claim')) {
      return route.fulfill({ status: 202, json: { status: 'waiting' } });
    }
    if (path.endsWith('/device-code/peek'))
      return route.fulfill({ json: { label: 'Firefox on Linux' } });
    if (path.endsWith('/me/pair') || path.endsWith('/device-code'))
      return route.fulfill({ json: {} });
    return route.fulfill({ json: ACCOUNT });
  });
}

/**
 * The codes the account boards show. The app makes its codes from crypto.getRandomValues, so the
 * run hands it these instead: the same code and QR code on every run, like the boards.
 */
const BOARD_CODES = {
  showCode: 'VRG72783',
  deviceCode: 'WD9RAAZR',
  recoveryCode: 'XG6A44W0MEZDGG5D0MV34TF0M',
};

/** The symbols of account codes (RECOVERY_CODE_ALPHABET of @balance/schema, Crockford base 32). */
const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** The next code the app makes (a random draw as long as `code`) comes out as `code`. */
async function nextCodeIs(page: Page, code: string): Promise<void> {
  await page.evaluate(
    ([wanted, alphabet]) => {
      const random = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = ((array: Uint8Array<ArrayBuffer>) => {
        if (array instanceof Uint8Array && array.length === wanted.length) {
          crypto.getRandomValues = random;
          array.set(Array.from(wanted, (symbol) => alphabet.indexOf(symbol)));
          return array;
        }
        return random(array);
      }) as typeof crypto.getRandomValues;
    },
    [code, CODE_ALPHABET] as const,
  );
}

const ACCOUNT_FLOW: Record<string, (page: Page) => Promise<void>> = {
  'account-signed-out': async (page) => {
    await answerAccountRoutes(page);
    await page.goto('/account');
  },
  'account-show-code': async (page) => {
    await nextCodeIs(page, BOARD_CODES.showCode);
    await page.getByRole('button', { name: /^Show a code/ }).click();
  },
  'account-recovery-code': async (page) => {
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: /^Use your recovery code/ }).click();
    await page.getByRole('textbox', { name: 'Recovery code' }).fill('K7QDM2XP9HTR4WCFJB6NAAAAA');
    await nextCodeIs(page, BOARD_CODES.recoveryCode);
    await page.getByRole('button', { name: 'Sign in with the code' }).click();
  },
  'account-signed-in': async (page) => {
    await page.getByRole('button', { name: 'I saved it' }).click();
  },
  'account-device-code': async (page) => {
    await nextCodeIs(page, BOARD_CODES.deviceCode);
    await page.getByRole('button', { name: /^Show a code/ }).click();
  },
  'account-scan': async (page) => {
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: /^Scan a code/ }).click();
  },
  'account-approve': async (page) => {
    await page.getByRole('textbox', { name: 'Code' }).fill('9tq2-h3mx');
  },
};

/** What the SSO boards' account answers hold (D57): the account at each step of the flow. */
type SsoAccount = 'linked' | 'unlinked' | 'moved' | 'linkOnly';

/**
 * The SSO boards (D57), on a device of their own, with Kanidm as the provider. The e2e server has
 * no provider, so this device answers the account routes itself. "Continue with Kanidm" leaves for
 * `/account?sso=signed_in` on this site: the same return the provider makes after a sign-in. On an
 * SSO-only server the screen leaves by itself: there the first return is `no_account`.
 */
function ssoFlow(): Record<string, (page: Page) => Promise<void>> {
  let account: SsoAccount = 'linked';
  let returns = 'signed_in';
  let undoServer: (() => Promise<void>) | null = null;
  const sso = (only: boolean) => ({ name: 'Kanidm', only });
  const linked = { linked_on: '2026-12-17', last_used_on: '2026-12-17' };
  const answer = () => ({
    ...ACCOUNT,
    passkeys: account === 'moved' || account === 'linkOnly' ? [] : ACCOUNT.passkeys,
    sso: account === 'linked' || account === 'moved' ? linked : null,
    recovery: account !== 'moved',
    link_only: account === 'linkOnly',
  });
  async function serve(page: Page, only: boolean): Promise<void> {
    if (undoServer !== null) await page.unroute('**/v1/instance');
    undoServer = await serverSays(page, { accounts: true, sso: sso(only) });
  }
  async function signInWithKanidm(page: Page, next: SsoAccount): Promise<void> {
    account = next;
    await page.getByRole('button', { name: 'Continue with Kanidm' }).click({ timeout: 15_000 });
    await page.getByText('Signed in with Kanidm.').waitFor({ timeout: 15_000 });
    await page.waitForURL((url) => url.pathname === '/account' && url.search === '');
    // The notice of the return is its own board; the next boards show the screen after it.
    await page.reload();
  }
  return {
    'account-sso-signed-out': async (page) => {
      await serve(page, false);
      await page.route('**/v1/accounts/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/sso/start')) {
          return route.fulfill({
            json: { url: new URL(`/account?sso=${returns}`, page.url()).href },
          });
        }
        if (path.endsWith('/sso/move')) {
          account = 'moved';
          return route.fulfill({ json: answer() });
        }
        if (path.endsWith('/sign-out')) return route.fulfill({ json: {} });
        return route.fulfill({ json: answer() });
      });
      await page.goto('/account');
    },
    'account-sso-refused': async (page) => {
      await page.goto('/account?sso=not_allowed');
    },
    'account-sso-signed-in': async (page) => {
      await page.goto('/account');
      await signInWithKanidm(page, 'linked');
    },
    'account-sso-move': async (page) => {
      await page.getByRole('button', { name: 'Move to Kanidm only' }).click();
    },
    'account-sso-unlinked': async (page) => {
      account = 'unlinked';
      await page.reload();
    },
    'account-sso-only-signed-out': async (page) => {
      await page.getByRole('button', { name: 'Sign out on this device' }).click();
      // Signed out first: a reload while the sign-out is still on its way keeps the session.
      await expect(page.getByRole('button', { name: 'Continue with Kanidm' })).toBeVisible();
      await serve(page, true);
      // A person who signed out is not sent straight back: a new tab would be.
      await page.evaluate(() => window.sessionStorage.clear());
      returns = 'no_account';
      await page.reload();
      await page.getByText(/^You have no account here yet/).waitFor({ timeout: 15_000 });
      await page.waitForURL((url) => url.pathname === '/account' && url.search === '');
      // Once per tab: the reload waits at the button.
      returns = 'signed_in';
      await page.reload();
    },
    'account-sso-only-signed-in': async (page) => {
      await signInWithKanidm(page, 'moved');
    },
    'account-sso-link-only': async (page) => {
      account = 'linkOnly';
      await page.reload();
    },
  };
}

/** The SSO screens, for their ids (each run makes its own flow: it keeps the account step). */
const SSO_SCREENS = ssoFlow();

function locate(page: Page, element: DesignElement): Locator {
  if (element.text !== undefined) return page.getByText(matcher(element.text));
  const name = matcher(element.name ?? '');
  return page.getByRole(element.role as Parameters<Page['getByRole']>[0], {
    name,
    exact: typeof name === 'string' ? true : undefined,
    level: element.level,
  });
}

function describeElement(element: DesignElement): string {
  return element.text === undefined
    ? `${element.role} "${element.name}"`
    : `text "${element.text}"`;
}

/**
 * Card rows whose content is not centred: in a `.split-line`, `.more__row`, `.add-row` or
 * `.open-row`, and in every flex row nested in one (a Category button, a value with a tile), each
 * visible child in the flow must have its middle within 1.5px of the middle of its row's content
 * box. Runs in the page.
 */
function offCentreRows(): string[] {
  const out: string[] = [];
  const isRow = (el: Element) => {
    const c = getComputedStyle(el);
    return (
      (c.display === 'flex' || c.display === 'inline-flex') &&
      c.flexDirection === 'row' &&
      c.flexWrap === 'nowrap'
    );
  };
  const check = (row: Element, root: Element): void => {
    const box = row.getBoundingClientRect();
    if (box.height === 0) return;
    const style = getComputedStyle(row);
    const top = box.top + parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth);
    const bottom =
      box.bottom - parseFloat(style.paddingBottom) - parseFloat(style.borderBottomWidth);
    const middle = (top + bottom) / 2;
    for (const child of row.children) {
      const c = getComputedStyle(child);
      if (c.position === 'absolute' || c.position === 'fixed' || c.display === 'none') continue;
      const r = child.getBoundingClientRect();
      if (r.height === 0) continue;
      const off = (r.top + r.bottom) / 2 - middle;
      if (Math.abs(off) > 1.5) {
        const text = (root.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
        out.push(`"${text}": ${child.getAttribute('class') ?? child.tagName} ${off.toFixed(1)}px`);
        return;
      }
      if (isRow(child)) check(child, root);
    }
  };
  for (const row of document.querySelectorAll('.split-line, .more__row, .add-row, .open-row')) {
    if (isRow(row)) check(row, row);
  }
  return out;
}

/**
 * Cards whose side inset is not the shared one: every visible `.split-card` pads its left and right
 * by the same amount as the first card on the screen (the person found the desktop group card
 * inset twice as far as the cards under it). Runs in the page.
 */
function unevenCardInsets(): string[] {
  const cards = [...document.querySelectorAll('.split-card')].filter(
    (card) => card.getBoundingClientRect().height > 0,
  );
  const inset = (card: Element) => {
    const c = getComputedStyle(card);
    return `${c.paddingLeft}/${c.paddingRight}`;
  };
  const first = cards[0];
  if (first === undefined) return [];
  const shared = inset(first);
  return cards
    .filter((card) => inset(card) !== shared)
    .map((card) => {
      const text = (card.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `"${text}": ${inset(card)} (others ${shared})`;
    });
}

/**
 * Main actions a person has to scroll for: on a screen taller than the window, the button that
 * saves or goes on is in the sticky footer (FormFooter), and that footer is in the window. While a
 * field has focus the footer gives way to the keyboard. A sheet keeps its own buttons. Runs in
 * the page.
 */
function actionsOutOfReach(): string[] {
  const root = document.documentElement;
  // Beside a list on a desktop, the screen is its panel: the list may scroll on its own.
  const scrolls = (button: Element) =>
    (button.closest('.desk-panel') ?? root).scrollHeight > root.clientHeight + 1;
  if (document.activeElement?.matches('input, select, textarea') === true) return [];
  const main =
    ':is(.button--block, .button[type="submit"]):not(.button--secondary), .pill-actions__main';
  return [...document.querySelectorAll(`main :is(${main})`)]
    .filter((button) => button.getBoundingClientRect().height > 0 && scrolls(button))
    .filter((button) => button.closest('[role="dialog"], [role="alertdialog"]') === null)
    .filter((button) => {
      if (button.closest('.form-actions') === null) return true;
      const { top, bottom } = button.getBoundingClientRect();
      return top < 0 || bottom > root.clientHeight;
    })
    .map((button) => (button.textContent ?? '').trim());
}

async function checkScreen(page: Page, screen: DesignScreen): Promise<void> {
  // Its elements first: until they show, the page may still be loading and not laid out.
  const required = (screen.elements ?? []).filter((e) => e.drift === undefined);
  for (const element of required) {
    await expect
      .soft(
        locate(page, element).first(),
        `${screen.id} (board ${screen.boards.light}): ${describeElement(element)}`,
      )
      .toBeVisible({ timeout: 5_000 });
  }
  // Nothing may push the page wider than the phone: a card's min-content once did (PR 81).
  const width = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect
    .soft(width.scroll, `${screen.id}: the page scrolls sideways`)
    .toBeLessThanOrEqual(width.client);
  // A row's label and its controls sit on one centre line (the person found rows whose label sat
  // at the top while the field beside it was centred).
  const offCentre = await page.evaluate(offCentreRows);
  expect.soft(offCentre, `${screen.id}: row content not centred`).toEqual([]);
  // Every card on a screen keeps one side inset, so rows in stacked cards line up.
  const insets = await page.evaluate(unevenCardInsets);
  expect.soft(insets, `${screen.id}: card inset differs`).toEqual([]);
  // The person found a Save button that had to be scrolled to while others float.
  const outOfReach = await page.evaluate(actionsOutOfReach);
  expect.soft(outOfReach, `${screen.id}: main action not in the floating footer`).toEqual([]);
  for (const element of (screen.elements ?? []).filter((e) => e.drift !== undefined)) {
    test.info().annotations.push({
      type: 'design drift',
      description: `${screen.id}: ${element.drift ?? ''}`,
    });
    expect
      .soft(
        await locate(page, element).count(),
        `${screen.id}: the app now shows ${describeElement(element)}. Remove its "drift" note in docs/design/screens.json`,
      )
      .toBe(0);
  }
}

/** Whether the spec has a way to reach the screen, on any of its phones. */
function reachable(id: string): boolean {
  return [
    REACH,
    FRESH_PHONE,
    NO_GROUP,
    ALONE,
    SEVERAL_GROUPS,
    BILLS,
    BALANCES,
    STRESS,
    UPCOMING,
    BIG_GROUP,
    RESTORED,
    COMMENTS,
    RESTORE_INTO,
    OPEN_RECEIPT,
    PIN_PHONE,
    PHOTO_SCAN,
    NAMES_SCAN,
    DESK_SCAN,
    ACCOUNT_FLOW,
    SSO_SCREENS,
  ].some((flow) => flow[id] !== undefined);
}

/** Screens with elements to look for, or a way to reach them for their picture. */
const checked = loadDesignMap().screens.filter(
  (s) => (s.elements ?? []).length > 0 || reachable(s.id),
);

/** DESIGN_ONLY=id,id runs only those screens (the group is still made), for quick iteration. */
const ONLY = new Set((process.env.DESIGN_ONLY ?? '').split(',').filter((id) => id !== ''));
const wanted = (id: string) => ONLY.size === 0 || ONLY.has(id);

test('every board with elements has a way to reach its screen', () => {
  const unreachable = checked.map((s) => s.id).filter((id) => !reachable(id));
  expect(unreachable, 'add a REACH entry in specs/49-design-match.spec.ts').toEqual([]);
});

test('every screen is taken, or says why not', () => {
  const screens = loadDesignMap().screens;
  const neither = screens.filter((s) => !reachable(s.id) && s.uncaptured === undefined);
  expect(
    neither.map((s) => s.id),
    'reach it in this spec, or give `uncaptured` a reason in docs/design/screens.json',
  ).toEqual([]);
  const both = screens.filter((s) => reachable(s.id) && s.uncaptured !== undefined);
  expect(
    both.map((s) => s.id),
    'taken now: remove `uncaptured` from docs/design/screens.json',
  ).toEqual([]);
});

/**
 * The screens are taken in parts that run in parallel, each on a group of its own made the same
 * way: one long test took about 4 minutes. Parts 1 and 2 take the screens of the fixture group
 * in their order, split in two; part 3 grows the group for the late screens; part 4 takes the
 * other phones that have groups of their own; part 5 the other phones in the fixture group.
 */
const PARTS = 5;

/**
 * Screens whose changes to the group the screens after them show. A part that does not take them
 * makes the same changes first, with no picture, so its screens match one long run.
 */
const GROUP_CHANGES = [
  // Saves the "Everyone equally" preset (Presets, the Preset pill of later forms and sheets).
  'add-expense-more',
  // Edits Groceries to 52.00 (Summary, the expense detail, Pay and the balances after it).
  'activity-undo',
];

for (let part = 1; part <= PARTS; part++)
  test(`the app shows what each design board shows, part ${part} of ${PARTS}`, async ({
    browser,
    newDevice,
    watch,
    runWorkerTick,
  }) => {
    test.setTimeout(1_200_000);
    // Set by the late screens of this run, or taken below.
    photosZip = { name: '', bytes: Buffer.alloc(0) };
    reached.clear();
    const { a, b, link } = await startFlat(newDevice, watch, FIXTURE.group);
    secondPhone = b.page;
    billPdf = await drawBillPdf(browser);
    // The boards show no provider rates (docs/design/fixture.json has none). The API's rate table
    // is shared by every spec of the run, so rates another spec seeded are dropped here: the
    // screens then look the same whichever specs ran before, in one run or in shards.
    await a.page.context().route('**/v1/rates?**', async (route) => {
      const response = await route.fetch();
      const reply = (await response.json()) as Record<string, unknown>;
      await route.fulfill({ response, json: { ...reply, rates: {} } });
    });
    // While the settings-pin states have a PIN set, the other device's sync gets 403 answers.
    watch.allowConsole.push(/Failed to load resource: the server responded with a status of 403/);
    // The offline states (offline()) last long enough for the live stream to try again and fail.
    watch.allowConsole.push(/Failed to load resource: net::ERR_INTERNET_DISCONNECTED/);
    // The long-names phone's server refuses its pushes (board Stress: changes wait unsent).
    watch.allowConsole.push(
      /^\[L\] Failed to load resource: the server responded with a status of 503/,
    );
    const page = a.page;
    await openTab(page, 'Expenses');
    for (const expense of FIXTURE.expenses) await addExpense(page, expense);
    // The full copy that the restore boards read: the fixture group as the boards draw it, before
    // the screens below add members, expenses and photos.
    await moreLink(page, 'Group data');
    fullCopy = await downloadFile(page, 'Download without photos');
    groupLink = link.url;

    const taken = (s: DesignScreen) => REACH[s.id] !== undefined && wanted(s.id);
    const early = checked.filter((s) => !LATE.includes(s.id) && taken(s));
    const late = LATE.map((id) => checked.find((s) => s.id === id)).filter(
      (s): s is DesignScreen => s !== undefined && taken(s),
    );
    const half = Math.ceil(early.length / 2);
    // The last part makes the late screens' changes with no picture (the other phones in the
    // fixture group see it as they leave it), then takes those phones.
    const screens = [early.slice(0, half), early.slice(half), late, []][part - 1] ?? late;
    const take = part <= 3;
    // Part 4 takes the phones with groups of their own, part 5 those in the fixture group.
    const inFixtureGroup = part === PARTS;
    /** Reaches a screen, takes it (unless only its changes to the group are wanted), and leaves. */
    const visit = async (screen: DesignScreen, take: boolean) => {
      const reach = REACH[screen.id];
      if (reach === undefined) return;
      if (screen.wide === true) await page.setViewportSize(DESKTOP);
      const undo = await reach(page);
      reached.add(screen.id);
      if (take) {
        await checkScreen(page, screen);
        await sideBySide(browser, page, screen);
      }
      if ((await openSheets(page)) > 0) await page.keyboard.press('Escape');
      if (undo !== undefined) await undo();
      if (await page.getByRole('link', { name: SCREEN_BACK }).count()) await leaveSheet(page);
      if (screen.wide === true) await page.setViewportSize(PHONE);
    };
    // What the screens of the earlier parts leave in the group, made here too.
    const first = screens[0] === undefined ? -1 : early.indexOf(screens[0]);
    for (const id of GROUP_CHANGES) {
      const earlier = early.find((s) => s.id === id);
      if (earlier === undefined || screens.includes(earlier)) continue;
      if (first !== -1 && early.indexOf(earlier) > first) continue;
      await test.step(`${id} (its changes only)`, () => visit(earlier, false));
    }
    let grown = false;
    for (const screen of screens) {
      if (LATE.includes(screen.id) && !grown) {
        // The backup with photos is taken before the group grows: the boards show three members.
        if (wanted('expense-detail-files') || wanted('expense-photos-pdf')) {
          await photosOnGroceries(page);
          photosZip = await downloadPhotosZip(page);
        }
        await growGroup(page);
        grown = true;
      }
      await test.step(take ? screen.id : `${screen.id} (its changes only)`, () =>
        visit(screen, take),
      );
    }

    // The other phones, in the last part only.
    if (take) return;

    // A run of only some screens may skip the late ones: the backup is then taken here.
    if (
      photosZip.bytes.length === 0 &&
      (wanted('expense-detail-files') || wanted('expense-photos-pdf'))
    ) {
      await photosOnGroceries(page);
      photosZip = await downloadPhotosZip(page);
    }

    // A device with no group (the first visit), one that opened the link but picked no name, and
    // one whose group has only its own member.
    const alone = async (device: Device) => {
      const { name, you } = FIXTURE.aloneGroup;
      await createGroup(device, { group: name, you, others: [] }, watch);
    };
    const group = async (device: Device, g: { name: string; you: string; others: string[] }) => {
      await createGroup(device, { group: g.name, you: g.you, others: g.others }, watch);
    };
    const several = async (device: Device) => {
      for (const g of FIXTURE.severalGroups) {
        await group(device, g);
        await addExpenses(device.page, g.expenses);
      }
      await expect(pill(device.page)).toHaveText('Synced');
    };
    // The big group is made on another phone; this one opens its link with no name picked yet.
    const bigGroup = async () => {
      const maker: Device = await newDevice('N');
      bigGroupLink = (
        await createGroup(
          maker,
          {
            group: FIXTURE.bigGroup.name,
            you: FIXTURE.bigGroup.you,
            others: FIXTURE.bigGroup.others,
          },
          watch,
        )
      ).url;
    };
    let removePin: (() => Promise<void>) | undefined;
    const pinned = async () => {
      removePin = await setPin(page);
    };
    // The last of each: whether the phone is in the fixture group (its link or its PIN).
    for (const [name, flow, start, fixtureGroup] of [
      ['D', NO_GROUP, undefined, false],
      ['C', FRESH_PHONE, undefined, true],
      ['F', ALONE, alone, false],
      ['T', SEVERAL_GROUPS, several, false],
      ['K', BALANCES, (device: Device) => group(device, FIXTURE.balancesGroup), false],
      ['L', STRESS, (device: Device) => group(device, FIXTURE.stressGroup), false],
      [
        'U',
        UPCOMING,
        async (device: Device) => {
          await group(device, FIXTURE.upcomingGroup);
          await addExpenses(device.page, FIXTURE.upcomingGroup.expenses);
        },
        false,
      ],
      ['M', BIG_GROUP, bigGroup, false],
      ['J', BILLS, (device: Device) => startBills(device, watch, runWorkerTick), false],
      ['P', RESTORED, restoreWithBill, false],
      [
        'T',
        COMMENTS,
        async (device: Device) => startComments(device, await newDevice('U'), watch),
        false,
      ],
      ['R', RESTORE_INTO, (device: Device) => groupToRestoreInto(device, watch), false],
      ['Q', OPEN_RECEIPT, (device: Device) => group(device, FIXTURE.group), false],
      [
        'W',
        NAMES_SCAN,
        (device: Device) => serverScans(device).then(() => group(device, FIXTURE.group)),
        false,
      ],
      // The Scanned receipt shows every member: these phones keep the boards' three.
      [
        'H',
        PHOTO_SCAN,
        (device: Device) => serverScans(device).then(() => group(device, FIXTURE.group)),
        false,
      ],
      ['I', DESK_SCAN, (device: Device) => group(device, FIXTURE.group), false],
      // Last: the group keeps its PIN until the flows are done, and a PIN stops a new phone joining.
      ['G', PIN_PHONE, pinned, true],
    ] as const) {
      if (fixtureGroup !== inFixtureGroup || !Object.keys(flow).some(wanted)) continue;
      const device: Device = await newDevice(name);
      if (start !== undefined) await start(device);
      for (const [id, reach] of Object.entries(flow)) {
        const screen = checked.find((s) => s.id === id);
        if (screen === undefined || !wanted(id)) continue;
        await test.step(id, async () => {
          const undo = await reach(device.page);
          await checkScreen(device.page, screen);
          await sideBySide(browser, device.page, screen);
          if (undo !== undefined) await undo();
        });
      }
    }

    if (removePin !== undefined) await removePin();
    if (inFixtureGroup) return;

    const accountDevice: Device = await newDevice('E');
    for (const [id, reach] of Object.entries(ACCOUNT_FLOW)) {
      const screen = checked.find((s) => s.id === id);
      if (screen === undefined || !wanted(id)) continue;
      await test.step(id, async () => {
        await reach(accountDevice.page);
        await checkScreen(accountDevice.page, screen);
        await sideBySide(browser, accountDevice.page, screen);
      });
    }

    // The SSO boards (D57) follow one another on their own device, so each step is reached even
    // when only some are wanted.
    if (!Object.keys(SSO_SCREENS).some(wanted)) return;
    const ssoDevice: Device = await newDevice('S');
    for (const [id, reach] of Object.entries(ssoFlow())) {
      const screen = checked.find((s) => s.id === id);
      if (screen === undefined) continue;
      await test.step(id, async () => {
        await reach(ssoDevice.page);
        if (!wanted(id)) return;
        await checkScreen(ssoDevice.page, screen);
        await sideBySide(browser, ssoDevice.page, screen);
      });
    }
  });
