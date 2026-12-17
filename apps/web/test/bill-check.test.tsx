import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/App';
import { createMemoryRouter } from '../src/app/router';
import { routes } from '../src/app/routes';
import { updateRecurring } from '../src/features/recurring';
import { loadState } from '../src/group/local';
import { en } from '../src/i18n/en';
import { outboxEvents } from './expenses-support';
import { resetAll } from './helpers';
import { postRun, saveBill, seedFlat, type Flat } from './recurring-support';

/*
 * Check the bill (17 Dec): a supplier's bill read from a PDF and put on the runs of a varying
 * bill. Every name, date and amount is made up.
 */

// The PDF library (pdf.js) is the edge: it gives the text layer of a made-up bill, one item a
// line. Reading the rows and the bill is the real code.
const pdf = vi.hoisted(() => ({ lines: [] as string[] }));
vi.mock('../src/features/scan/pdf/lib', async () => {
  const { viewportMatrix } = await import('@balance/receipt-reader');
  const A4 = { width: 595, height: 842 };
  const doc = () => ({
    pageCount: 1,
    page: () =>
      Promise.resolve({
        facts: { chars: 1, width: A4.width, height: A4.height, pictures: [] },
        items: pdf.lines.map((str, i) => ({
          str,
          transform: [9, 0, 0, 9, 40, A4.height - 60 - i * 14],
          width: str.length * 9 * 0.6,
          height: 9,
        })),
        rotate: 0,
        viewport: (scale: number, rotation: number) =>
          viewportMatrix([0, 0, A4.width, A4.height], scale, rotation),
      }),
    render: () => Promise.reject(new Error('not drawn')),
    picture: () => Promise.resolve(null),
    close: () => Promise.resolve(),
  });
  return { browserPdf: { open: () => Promise.resolve(doc()), encode: () => Promise.reject() } };
});

const s = en.billCheck;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
});

afterEach(async () => {
  vi.useRealTimers();
  pdf.lines = [];
  await resetAll();
});

/** A varying bill with real runs on 15 Oct and 15 Nov and an estimate run on 15 Dec. */
async function estimateRun(g: Flat): Promise<{ billId: string; runId: string }> {
  const billId = await saveBill(g, { anchor_date: '2026-10-15' });
  await postRun(g, billId, '2026-10-15');
  await postRun(g, billId, '2026-11-15');
  const bill = (await loadState(g.groupId)).recurring[billId];
  if (bill === undefined) throw new Error('no bill');
  await updateRecurring(g.who, billId, bill.version, { ...bill.data, varies: true });
  await postRun(g, billId, '2026-12-15');
  const run = Object.values((await loadState(g.groupId)).expenses).find(
    (e) => e.data.occurrence_date === '2026-12-15',
  );
  if (run === undefined) throw new Error('no run');
  return { billId, runId: run.id };
}

/** A bill of 15 Dec for the month before it, with a credit for the month before that. */
const BILL_OF_DECEMBER = [
  'Your flat account',
  '15th Nov. 2026 - 14th Dec. 2026',
  'On 15th Nov. 2026 your previous balance was   £0.00',
  '1. We have charged you',
  'Rent   15th Nov. 2026 - 14th Dec. 2026   - £950.00',
  '2. We have credited you',
  'Refund of a fee',
  '(15th Oct. 2026 - 14th Nov. 2026)',
  '20th Nov. 2026   + £30.00',
  '3. You have paid',
  'Direct Debit collection - 1st Dec. 2026   + £920.00',
  'On 14th Dec. 2026 your new balance is   £0.00',
];

async function openWithBill(runId: string) {
  const router = createMemoryRouter(routes, { initialEntries: [`/expenses/${runId}/bill`] });
  render(<App router={router} />);
  const input = await screen.findByLabelText(s.fileLabel, { selector: 'input' });
  await userEvent.upload(input, new File(['%PDF'], 'bill-dec.pdf', { type: 'application/pdf' }));
  return router;
}

describe('Check the bill', () => {
  it('replaces the estimate, spreads a credit onto the month it is for, and saves the runs', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    pdf.lines = BILL_OF_DECEMBER;
    const router = await openWithBill(runId);
    expect(await screen.findByText(s.addsUp('£ 920.00'))).toBeVisible();
    const changes = screen.getByRole('region', { name: new RegExp(s.changesTitle, 'i') });
    expect(within(changes).getByText(s.replaces)).toBeVisible();
    expect(within(changes).getByText(s.change('-£ 30.00'))).toBeVisible();
    expect(screen.getByText('£ 920.00')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: s.save(2) }));
    await vi.waitFor(async () => {
      const updates = (await outboxEvents()).filter((e) => e.type === 'expense.updated');
      expect(updates.map((e) => (e.payload as { amount: number }).amount).sort()).toEqual([
        87000, 95000,
      ]);
      expect(updates.some((e) => 'estimate' in (e.payload as object))).toBe(false);
    });
    expect(router.state.location.pathname).toBe(`/expenses/${runId}`);
  });

  it('holds Save while a fixed line no longer adds up, unless Save anyway', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    pdf.lines = BILL_OF_DECEMBER;
    await openWithBill(runId);
    await userEvent.click(await screen.findByRole('button', { name: /Rent/ }));
    const amount = await screen.findByLabelText(s.line.amount, { selector: 'input' });
    await userEvent.clear(amount);
    await userEvent.type(amount, '940.00');
    await userEvent.click(screen.getByRole('button', { name: s.line.done }));
    expect(await screen.findByText(s.differs('£ 910.00', '£ 920.00'))).toBeVisible();
    expect(screen.getByRole('button', { name: s.save(2) })).toBeDisabled();
    expect(screen.getByRole('button', { name: s.saveAnyway })).toBeEnabled();
  });

  it('says when a PDF has no lines to read', async () => {
    const g = await seedFlat();
    const { runId } = await estimateRun(g);
    await openWithBill(runId);
    expect(await screen.findByText(s.failed.no_text)).toBeVisible();
  });
});
